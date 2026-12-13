'use strict';

const {randomUUID}=require('node:crypto');
const {readAdminPage}=require('./admin-pagination');
const {mobileNumber,thbAmount,promptPayImage}=require('./promptpay');
const {dateISO}=require('../frontend/shared/visit-schedule');

const uuid='[a-f0-9-]{36}';
const packageRoute=new RegExp('^/api/admin/promotions/packages/('+uuid+')$');
const adminOrderRoute=new RegExp('^/api/admin/promotions/orders/('+uuid+')(?:/(receipt))?$');
const ownerOrderRoute=new RegExp('^/api/business/promotions/orders/('+uuid+')/(qr|payment|receipt|cancel)$');

function createPromotions(db,{enabled,initialPhone,initialLabel}){
  db.exec([
    'CREATE TABLE IF NOT EXISTS promotion_settings (',
    'id INTEGER PRIMARY KEY CHECK(id=1), phone TEXT NOT NULL, receiver_label TEXT NOT NULL);',
    'CREATE TABLE IF NOT EXISTS promotion_packages (',
    'id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT \'\',',
    'price_satang INTEGER NOT NULL, duration_days INTEGER NOT NULL, active INTEGER NOT NULL,',
    'updated_at TEXT NOT NULL);',
    'CREATE TABLE IF NOT EXISTS promotion_orders (',
    'id TEXT PRIMARY KEY, business_id TEXT NOT NULL, business_name TEXT NOT NULL,',
    'package_id TEXT NOT NULL REFERENCES promotion_packages(id), package_name TEXT NOT NULL,',
    'place_slug TEXT NOT NULL, place_name TEXT NOT NULL, headline TEXT NOT NULL, message TEXT NOT NULL,',
    'price_satang INTEGER NOT NULL, duration_days INTEGER NOT NULL, receiver_phone TEXT NOT NULL,',
    'receiver_label TEXT NOT NULL, requested_start TEXT NOT NULL DEFAULT \'\',',
    "payment_state TEXT NOT NULL DEFAULT 'awaiting_payment', ad_state TEXT NOT NULL DEFAULT 'review',",
    "submitted_ref TEXT NOT NULL DEFAULT '', submitted_at TEXT NOT NULL DEFAULT '',",
    "verified_ref TEXT NOT NULL DEFAULT '', verified_at TEXT NOT NULL DEFAULT '',",
    "payment_note TEXT NOT NULL DEFAULT '', ad_note TEXT NOT NULL DEFAULT '',",
    "refund_ref TEXT NOT NULL DEFAULT '', refund_at TEXT NOT NULL DEFAULT '',",
    "starts_at TEXT NOT NULL DEFAULT '', ends_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
    "CREATE UNIQUE INDEX IF NOT EXISTS promotion_verified_ref ON promotion_orders(verified_ref) WHERE verified_ref<>'';",
    'CREATE INDEX IF NOT EXISTS promotion_owner_orders ON promotion_orders(business_id,created_at);',
    'CREATE INDEX IF NOT EXISTS promotion_live_orders ON promotion_orders(payment_state,ad_state,starts_at,ends_at);'
  ].join(' '));
  const initial=mobileNumber(initialPhone);
  if(initial)db.prepare('INSERT OR IGNORE INTO promotion_settings VALUES(1,?,?)').run(initial,initialLabel||'GoAround');

  const scope="p.status='published' AND b.status='approved' AND owners.business_id=r.business_id";
  const findOrder=db.prepare('SELECT * FROM promotion_orders WHERE id=?');
  const findPackage=db.prepare('SELECT * FROM promotion_packages WHERE id=?');
  const mask=phone=>phone?'••••••'+phone.slice(-4):'';
  const utcNow=()=>new Date().toISOString();

  function transaction(operation){
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=operation();
      db.exec('COMMIT');
      return result;
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function settings(){
    return db.prepare('SELECT phone,receiver_label FROM promotion_settings WHERE id=1').get();
  }

  function packageOutput(row){
    return {id:row.id,name:row.name,description:row.description,amount:thbAmount(row.price_satang),
      durationDays:row.duration_days,active:!!row.active};
  }

  function orderOutput(row){
    return {
      id:row.id,packageName:row.package_name,businessName:row.business_name,placeId:row.place_slug,placeName:row.place_name,
      headline:row.headline,message:row.message,amount:thbAmount(row.price_satang),durationDays:row.duration_days,
      receiverLabel:row.receiver_label,recipientLast4:mask(row.receiver_phone),requestedStart:row.requested_start,
      paymentState:row.payment_state,adState:row.ad_state,paymentNote:row.payment_note,adNote:row.ad_note,
      bankReference:row.submitted_ref,transferTime:row.submitted_at,paidAt:row.verified_at,
      refundAt:row.refund_at,startsAt:row.starts_at,endsAt:row.ends_at,createdAt:row.created_at
    };
  }

  function orderList(params,businessId,fail){
    const filters=[];
    if(businessId)filters.push(['business_id=?',businessId]);
    else{
      const state=params.get('scope')||'all';
      if(state==='open')filters.push([`?=1 AND (payment_state='payment_review' OR
        (ad_state='review' AND payment_state NOT IN ('cancelled','refunded')) OR
        (payment_state='paid' AND ad_state='rejected'))`,1]);
      else if(['payment_review','paid'].includes(state))filters.push(['payment_state=?',state]);
      else if(state!=='all')fail(400,'สถานะคำสั่งซื้อไม่ถูกต้อง');
    }
    const {rows,pagination}=readAdminPage(db,params,{
      select:'*',from:'promotion_orders',filters,
      search:['id','place_name','business_name','package_name','submitted_ref','verified_ref'],
      order:'created_at DESC,id DESC',defaultLimit:20
    });
    return {orders:rows.map(orderOutput),pagination};
  }

  function receiptFor(row,fail){
    if(!row)fail(404,'ไม่พบคำสั่งซื้อ');
    if(!row.verified_at)fail(409,'ยังไม่มีหลักฐานรับชำระเงิน');
    return {receipt:{...orderOutput(row),number:'GA-'+row.id.replaceAll('-','').toUpperCase()}};
  }

  function amount(value,fail){
    const text=String(value??'').trim();
    if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(text))fail(400,'กรอกยอดเงินเป็นบาท ทศนิยมไม่เกินสองหลัก');
    const [whole,fraction='']=text.split('.');
    const satang=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    if(satang<1||satang>100000000)fail(400,'จำนวนเงินอยู่นอกช่วงที่รองรับ');
    return satang;
  }

  function reference(value,validString,fail){
    const text=validString(value,80,'เลขอ้างอิง',{required:true}).toUpperCase();
    if(!/^[A-Z0-9][A-Z0-9 ./_-]{4,79}$/.test(text))fail(400,'ใช้เลขอ้างอิงธุรกรรมตามที่แสดงในรายการโอน');
    return text;
  }

  function thaiTime(value,validString,fail){
    const text=validString(value,16,'เวลาโอน',{required:true});
    if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)||!dateISO(text.slice(0,10)))fail(400,'ระบุวันและเวลาโอนตามเวลาไทย');
    return new Date(text+':00+07:00').toISOString();
  }

  function ownedPlace(businessId,placeSlug){
    return db.prepare([
      'SELECT p.slug,p.name_th,p.name_en FROM place_owners o JOIN places p ON p.slug=o.place_slug',
      "WHERE o.business_id=? AND p.slug=? AND p.status='published'"
    ].join(' ')).get(businessId,placeSlug);
  }

  function newOrder({business,user},body,validString,fail){
    if(!enabled||!settings()?.phone)fail(503,'ยังไม่ได้เปิดรับชำระค่าโปรโมต');
    if(business.status!=='approved'||!user.email_verified)fail(403,'ยืนยันอีเมลและสิทธิ์จัดการร้านก่อนซื้อโปรโมต');
    const placeId=validString(body?.placeId,65,'สถานที่',{required:true});
    const packageId=validString(body?.packageId,36,'แพ็กเกจ',{required:true});
    const message=validString(body?.message,240,'ข้อความโฆษณา');
    const requested=validString(body?.startDate,10,'วันที่เริ่ม');
    const headline=validString(body?.headline,100,'หัวข้อโฆษณา');
    if(requested&&!dateISO(requested))fail(400,'วันที่เริ่มไม่ถูกต้อง');
    if(requested){
      const today=dateISO(new Date(Date.now()+7*3600000).toISOString().slice(0,10));
      const limit=new Date(Date.now()+7*3600000+60*86400000).toISOString().slice(0,10);
      if(requested<today||requested>limit)fail(400,'เลือกวันที่เริ่มตั้งแต่วันนี้ในช่วง 60 วัน');
    }
    return transaction(()=>{
      const receiver=settings();
      const pack=findPackage.get(packageId),place=ownedPlace(business.id,placeId);
      if(!pack?.active)fail(404,'แพ็กเกจนี้ปิดขายแล้ว');
      if(!place)fail(403,'โปรโมตได้เฉพาะร้านที่เผยแพร่และอยู่ในความดูแลของคุณ');
      const now=utcNow(),id=randomUUID(),name=place.name_th||place.name_en;
      const open=db.prepare(`SELECT 1 FROM promotion_orders WHERE business_id=? AND place_slug=? AND ad_state<>'rejected'
        AND (payment_state IN ('awaiting_payment','payment_review') OR (payment_state='paid' AND (ends_at='' OR ends_at>?)))`).get(business.id,placeId,now);
      if(open)fail(409,'ร้านนี้มีคำสั่งซื้อที่ยังดำเนินการหรือมีโฆษณาที่ยังไม่สิ้นสุด');
      db.prepare([
        'INSERT INTO promotion_orders(id,business_id,business_name,package_id,package_name,place_slug,place_name,headline,message,',
        'price_satang,duration_days,receiver_phone,receiver_label,requested_start,created_at,updated_at)',
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      ].join(' ')).run(id,business.id,business.name,pack.id,pack.name,placeId,name,headline||name,message,
        pack.price_satang,pack.duration_days,receiver.phone,receiver.receiver_label,requested,now,now);
      return orderOutput(findOrder.get(id));
    });
  }

  function startWhenReady(row,now){
    if(row.payment_state!=='paid'||row.ad_state!=='approved'||row.starts_at)return;
    const requested=row.requested_start?new Date(row.requested_start+'T00:00:00+07:00').toISOString():now;
    const start=requested>now?requested:now;
    const end=new Date(Date.parse(start)+row.duration_days*86400000).toISOString();
    db.prepare('UPDATE promotion_orders SET starts_at=?,ends_at=? WHERE id=?').run(start,end,row.id);
  }

  function decision(id,body,validString,fail){
    const action=body?.action;
    return transaction(()=>{
      const row=findOrder.get(id);
      if(!row)fail(404,'ไม่พบคำสั่งซื้อ');
      const now=utcNow();
      const note=validString(body?.note,300,'หมายเหตุ');
      if(action==='verify_payment'){
        if(row.payment_state!=='payment_review')fail(409,'คำสั่งซื้อนี้ไม่อยู่ในคิวตรวจยอด');
        const paid=amount(body?.amount,fail);
        const ref=reference(body?.reference,validString,fail);
        if(body?.bankChecked!==true)fail(400,'ยืนยันว่าตรวจรายการที่เข้าบัญชีแล้ว');
        if(paid!==row.price_satang||ref!==row.submitted_ref)fail(409,'ยอดหรือเลขอ้างอิงไม่ตรงกับคำสั่งซื้อ');
        if(db.prepare('SELECT 1 FROM promotion_orders WHERE verified_ref=?').get(ref))fail(409,'เลขอ้างอิงนี้ใช้กับคำสั่งซื้ออื่นแล้ว');
        db.prepare("UPDATE promotion_orders SET payment_state='paid',verified_ref=?,verified_at=?,payment_note=?,updated_at=? WHERE id=?")
          .run(ref,now,note,now,id);
      }else if(action==='reject_payment'){
        if(row.payment_state!=='payment_review')fail(409,'คำสั่งซื้อนี้ไม่อยู่ในคิวตรวจยอด');
        if(!note)fail(400,'ระบุเหตุผลที่ตรวจยอดไม่ผ่าน');
        db.prepare("UPDATE promotion_orders SET payment_state='awaiting_payment',payment_note=?,updated_at=? WHERE id=?").run(note,now,id);
      }else if(action==='approve_ad'){
        if(row.ad_state!=='review'||['cancelled','refunded'].includes(row.payment_state))fail(409,'แคมเปญนี้ไม่รออนุมัติ');
        if(!ownedPlace(row.business_id,row.place_slug))fail(409,'สถานที่ไม่พร้อมเผยแพร่');
        const headline=validString(body?.headline??row.headline,100,'หัวข้อโฆษณา',{required:true});
        const message=validString(body?.message??row.message,240,'ข้อความโฆษณา');
        db.prepare("UPDATE promotion_orders SET ad_state='approved',headline=?,message=?,ad_note=?,updated_at=? WHERE id=?").run(headline,message,note,now,id);
      }else if(action==='reject_ad'){
        if(row.ad_state==='rejected'||['cancelled','refunded'].includes(row.payment_state))fail(409,'แคมเปญนี้ถูกปิดแล้ว');
        if(!note)fail(400,'ระบุเหตุผลที่ปิดแคมเปญ');
        db.prepare("UPDATE promotion_orders SET ad_state='rejected',ad_note=?,updated_at=? WHERE id=?").run(note,now,id);
      }else if(action==='refund'){
        if(row.payment_state!=='paid'||row.ad_state!=='rejected')fail(409,'บันทึกคืนเงินได้หลังปิดโฆษณาที่รับชำระแล้ว');
        if(body?.bankChecked!==true)fail(400,'ยืนยันว่าตรวจรายการคืนเงินแล้ว');
        if(amount(body?.amount,fail)!==row.price_satang)fail(409,'บันทึกได้เมื่อคืนเงินครบตามยอดคำสั่งซื้อ');
        const ref=reference(body?.reference,validString,fail);
        if(db.prepare('SELECT 1 FROM promotion_orders WHERE refund_ref=?').get(ref))fail(409,'เลขอ้างอิงคืนเงินนี้ใช้แล้ว');
        db.prepare("UPDATE promotion_orders SET payment_state='refunded',refund_ref=?,refund_at=?,payment_note=?,updated_at=? WHERE id=?")
          .run(ref,now,note,now,id);
      }else{
        fail(400,'ไม่รองรับคำสั่งนี้');
      }
      startWhenReady(findOrder.get(id),now);
      return orderOutput(findOrder.get(id));
    });
  }

  function publicPromotions(){
    if(!enabled)return [];
    const at=utcNow();
    return db.prepare([
      'SELECT r.id,r.place_slug AS placeId,r.headline,r.message,p.cover AS image FROM promotion_orders r',
      'JOIN place_owners owners ON owners.place_slug=r.place_slug JOIN places p ON p.slug=r.place_slug',
      'JOIN businesses b ON b.id=r.business_id WHERE '+scope,
      "AND r.payment_state='paid' AND r.ad_state='approved' AND r.starts_at<=? AND r.ends_at>?",
      'ORDER BY r.starts_at DESC,r.id'
    ].join(' ')).all(at,at);
  }

  async function handle(req,res,route,method,params,helpers){
    const {reply,fail,checkOrigin,jsonBody,validString,requireBusiness,requireAdmin,auditAdmin}=helpers;
    if(route==='/api/promotions/featured'&&method==='GET')return reply(res,200,{featured:publicPromotions()});
    if(route==='/api/business/promotions'&&['GET','POST'].includes(method)){
      const owner=requireBusiness(req);
      if(method==='POST'){
        checkOrigin(req);
        return reply(res,201,{order:newOrder(owner,await jsonBody(req),validString,fail)});
      }
      const pay=settings(),{business,user}=owner;
      const eligible=business.status==='approved'&&!!user.email_verified;
      const places=eligible?db.prepare("SELECT p.slug AS id,coalesce(nullif(p.name_th,''),p.name_en) AS name FROM places p JOIN place_owners o ON o.place_slug=p.slug WHERE p.status='published' AND o.business_id=? ORDER BY name").all(business.id):[];
      return reply(res,200,{available:enabled&&!!pay?.phone&&eligible,places,
        packages:db.prepare('SELECT * FROM promotion_packages WHERE active=1 ORDER BY price_satang,id').all().map(packageOutput),
        ...orderList(params,business.id,fail)});
    }

    const ownerMatch=ownerOrderRoute.exec(route);
    if(ownerMatch){
      const owner=requireBusiness(req),[,id,step]=ownerMatch;
      const row=findOrder.get(id);
      if(!row||row.business_id!==owner.business.id)fail(404,'ไม่พบคำสั่งซื้อ');
      if(step==='receipt'&&method==='GET')return reply(res,200,receiptFor(row,fail));
      if(step==='qr'&&method==='GET'){
        if(!enabled||owner.business.status!=='approved'||!owner.user.email_verified||!ownedPlace(owner.business.id,row.place_slug)||row.payment_state!=='awaiting_payment'||row.ad_state==='rejected')fail(409,'คำสั่งซื้อนี้ยังไม่พร้อมรับชำระ');
        return reply(res,200,{qr:promptPayImage(row.receiver_phone,row.price_satang),amount:thbAmount(row.price_satang),recipientLast4:mask(row.receiver_phone),receiverLabel:row.receiver_label});
      }
      if(method!=='POST'||!['payment','cancel'].includes(step))fail(405,'Unsupported promotion action');
      checkOrigin(req);
      if(step==='cancel'){
        const changed=db.prepare("UPDATE promotion_orders SET payment_state='cancelled',updated_at=? WHERE id=? AND payment_state='awaiting_payment' AND submitted_ref=''").run(utcNow(),id);
        if(!changed.changes)fail(409,'ยกเลิกไม่ได้หลังส่งรายละเอียดการโอน ให้ติดต่อแอดมิน');
        return reply(res,200,{order:orderOutput(findOrder.get(id))});
      }
      const body=await jsonBody(req);
      const ref=reference(body?.reference,validString,fail);
      const time=thaiTime(body?.transferTime,validString,fail);
      if(Date.parse(time)>Date.now()+300000||Date.parse(time)<Date.parse(row.created_at)-60000)fail(400,'ตรวจวันและเวลาโอนให้ตรงกับคำสั่งซื้อ');
      if(!owner.user.email_verified)fail(403,'ยืนยันอีเมลก่อนส่งข้อมูลชำระเงิน');
      const changed=db.prepare("UPDATE promotion_orders SET payment_state='payment_review',submitted_ref=?,submitted_at=?,payment_note='',updated_at=? WHERE id=? AND payment_state='awaiting_payment'")
        .run(ref,time,utcNow(),id);
      if(!changed.changes)fail(409,'คำสั่งซื้อนี้ไม่ได้รอส่งข้อมูลชำระเงิน');
      return reply(res,200,{order:orderOutput(findOrder.get(id))});
    }

    if(!route.startsWith('/api/admin/promotions'))return null;
    requireAdmin(req);
    if(route==='/api/admin/promotions'&&method==='GET'){
      const receiver=settings();
      return reply(res,200,{enabled,receiverLabel:receiver?.receiver_label||'GoAround',recipientLast4:mask(receiver?.phone),
        packages:db.prepare('SELECT * FROM promotion_packages ORDER BY active DESC,price_satang,id').all().map(packageOutput),
        ...orderList(params,null,fail)});
    }
    const adminOrder=adminOrderRoute.exec(route);
    if(adminOrder?.[2]==='receipt'&&method==='GET')return reply(res,200,receiptFor(findOrder.get(adminOrder[1]),fail));
    if(method!=='POST'&&method!=='PUT')fail(405,'Unsupported promotion action');
    checkOrigin(req);
    const body=await jsonBody(req);
    if(route==='/api/admin/promotions/settings'&&method==='POST'){
      const suppliedPhone=validString(body?.phone,20,'เบอร์พร้อมเพย์');
      const phone=suppliedPhone?mobileNumber(suppliedPhone):settings()?.phone;
      if(!phone)fail(400,'กรอกเบอร์มือถือที่ผูกพร้อมเพย์');
      const label=validString(body?.receiverLabel,100,'ชื่อผู้รับเงิน',{required:true});
      db.prepare('INSERT INTO promotion_settings VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET phone=excluded.phone,receiver_label=excluded.receiver_label').run(phone,label);
      auditAdmin(req,'promotion.receiver_update','promotion_settings','1',{});
      return reply(res,200,{receiverLabel:label,recipientLast4:mask(phone)});
    }
    const editPackage=packageRoute.exec(route);
    if((route==='/api/admin/promotions/packages'&&method==='POST')||(editPackage&&method==='PUT')){
      const id=editPackage?.[1]||randomUUID();
      if(editPackage&&!findPackage.get(id))fail(404,'ไม่พบแพ็กเกจ');
      const name=validString(body?.name,90,'ชื่อแพ็กเกจ',{required:true});
      const description=validString(body?.description,240,'รายละเอียด');
      const satang=amount(body?.amount,fail),days=Number(body?.durationDays);
      if(!Number.isInteger(days)||days<1||days>90)fail(400,'กำหนดระยะเวลา 1–90 วัน');
      if(typeof body?.active!=='boolean')fail(400,'เลือกสถานะเปิดขาย');
      db.prepare([
        'INSERT INTO promotion_packages VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET',
        'name=excluded.name,description=excluded.description,price_satang=excluded.price_satang,',
        'duration_days=excluded.duration_days,active=excluded.active,updated_at=excluded.updated_at'
      ].join(' ')).run(id,name,description,satang,days,body.active?1:0,utcNow());
      auditAdmin(req,editPackage?'promotion.package_update':'promotion.package_create','promotion_package',id,{amount:thbAmount(satang),durationDays:days,active:body.active});
      return reply(res,editPackage?200:201,{package:packageOutput(findPackage.get(id))});
    }
    if(adminOrder&&!adminOrder[2]&&method==='POST'){
      const order=decision(adminOrder[1],body,validString,fail);
      auditAdmin(req,'promotion.'+body.action,'promotion_order',order.id,{paymentState:order.paymentState,adState:order.adState});
      return reply(res,200,{order});
    }
    fail(404,'Unknown promotion route');
  }

  return {handle};
}

module.exports={createPromotions};
