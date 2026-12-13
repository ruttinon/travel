'use strict';

const {randomUUID}=require('node:crypto');
const {readAdminPage}=require('./admin-pagination');
const {createBookingNotices}=require('./booking-notices');
const {dateISO}=require('../frontend/shared/visit-schedule');
const placePattern=/^[-a-z0-9]{1,65}$/;
const roles=['manager','staff'];

function createReservations(db){
  db.exec([
    "CREATE TABLE IF NOT EXISTS branch_staff (",
    "place_slug TEXT NOT NULL REFERENCES places(slug) ON DELETE CASCADE,",
    "business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,",
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
    "role TEXT NOT NULL CHECK(role IN ('manager','staff')), PRIMARY KEY(place_slug,business_id,user_id));",
    "CREATE INDEX IF NOT EXISTS branch_staff_by_user ON branch_staff(user_id);",
    "CREATE TABLE IF NOT EXISTS booking_slots (",
    "id TEXT PRIMARY KEY, place_slug TEXT NOT NULL REFERENCES places(slug) ON DELETE CASCADE,",
    "business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, title TEXT NOT NULL,",
    "starts_at TEXT NOT NULL, capacity INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0);",
    "CREATE INDEX IF NOT EXISTS booking_slots_by_place ON booking_slots(place_slug,starts_at);",
    "CREATE TABLE IF NOT EXISTS booking_requests (",
    "id TEXT PRIMARY KEY, slot_id TEXT NOT NULL REFERENCES booking_slots(id) ON DELETE CASCADE,",
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, guests INTEGER NOT NULL,",
    "note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','declined','cancelled')),",
    "created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
    "CREATE UNIQUE INDEX IF NOT EXISTS booking_active_request ON booking_requests(slot_id,user_id) WHERE status IN ('pending','confirmed');",
    "CREATE INDEX IF NOT EXISTS booking_by_user ON booking_requests(user_id,updated_at);"
  ].join(' '));

  const alterations=[
    ['booking_requests','reason',"TEXT NOT NULL DEFAULT ''"],
    ['booking_requests','cancelled_by',"TEXT NOT NULL DEFAULT ''"],
    ['booking_slots','cancelled_at',"TEXT NOT NULL DEFAULT ''"]
  ];
  for(const [table,column,schema] of alterations){
    if(!db.prepare('PRAGMA table_info('+table+')').all().some(field=>field.name===column)){
      db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+schema);
    }
  }
  const notices=createBookingNotices(db);
  const updateRequest=db.prepare('UPDATE booking_requests SET status=?,updated_at=?,reason=?,cancelled_by=? WHERE id=?');

  const currentBranches="place_owners o JOIN businesses b ON b.id=o.business_id JOIN places p ON p.slug=o.place_slug";
  const teams=" LEFT JOIN branch_staff t ON t.place_slug=o.place_slug AND t.business_id=o.business_id AND t.user_id=?";
  const live="b.status='approved' AND p.status='published'";
  const occupancy="coalesce((SELECT sum(r.guests) FROM booking_requests r WHERE r.slot_id=s.id AND r.status='confirmed'),0)";
  const slotInfo='s.id,s.title,s.starts_at AS startsAt,s.capacity,s.closed,s.cancelled_at AS cancelledAt';
  const elapsed="r.status='pending' AND s.starts_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const requestUpdated='CASE WHEN '+elapsed+' THEN s.starts_at ELSE r.updated_at END';
  const requestInfo='r.id,r.slot_id AS slotId,r.guests,r.note,r.reason,r.cancelled_by AS cancelledBy,'+
    'CASE WHEN '+elapsed+" THEN 'expired' ELSE r.status END AS status,"+requestUpdated+
    ' AS updatedAt,s.title,s.starts_at AS startsAt,p.name_th AS name';
  const findSlot=db.prepare("SELECT "+slotInfo+",s.place_slug,s.business_id,s.capacity-"+occupancy+" AS available FROM booking_slots s WHERE s.id=?");
  const findRequest=db.prepare("SELECT r.*,s.starts_at,s.place_slug,s.business_id FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id WHERE r.id=?");
  const utcNow=()=>new Date().toISOString();

  function branch(place,userId,fail){
    const access=db.prepare("SELECT b.id AS businessId,p.name_th AS name,CASE WHEN b.owner_id=? THEN 'owner' ELSE t.role END AS role FROM "+
      currentBranches+teams+" WHERE o.place_slug=? AND "+live+" AND (b.owner_id=? OR t.role IS NOT NULL)")
      .get(userId,userId,place,userId);
    if(!access)fail(404,'ไม่พบสาขาที่คุณมีสิทธิ์จัดการ');
    return access;
  }

  function tx(callback){
    db.exec('BEGIN IMMEDIATE');
    try{
      const state=callback();
      db.exec('COMMIT');
      return state;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }

  function publicSlots(place,fail){
    if(!placePattern.test(place))fail(400,'Invalid place');
    const row=db.prepare("SELECT p.name_th AS name FROM "+currentBranches+" WHERE o.place_slug=? AND "+live).get(place);
    if(!row)fail(404,'ร้านยังไม่เปิดรับจอง');
    const slots=db.prepare("SELECT "+slotInfo+",s.capacity-"+occupancy+" AS available FROM booking_slots s JOIN place_owners o ON o.place_slug=s.place_slug AND o.business_id=s.business_id WHERE s.place_slug=? AND s.closed=0 AND s.starts_at>? ORDER BY startsAt,id LIMIT 50")
      .all(place,utcNow());
    return {name:row.name,slots};
  }

  function myBookings(userId,params){
    const {rows,pagination}=readAdminPage(db,params,{select:requestInfo+',s.place_slug AS placeId',from:'booking_requests r JOIN booking_slots s ON s.id=r.slot_id JOIN places p ON p.slug=s.place_slug',
      filters:[['r.user_id=?',userId]],order:'updatedAt DESC,r.id DESC',defaultLimit:20});
    return {requests:rows,pagination};
  }

  function myBranches(userId){
    return db.prepare("SELECT o.place_slug AS placeId,p.name_th AS name,CASE WHEN b.owner_id=? THEN 'owner' ELSE t.role END AS role FROM "+
      currentBranches+teams+" WHERE "+live+" AND (b.owner_id=? OR t.role IS NOT NULL) ORDER BY p.name_th,p.slug")
      .all(userId,userId,userId);
  }

  function manage(place,userId,params,fail){
    const access=branch(place,userId,fail);
    const {rows,pagination}=readAdminPage(db,params,{
      select:requestInfo+',u.name AS guestName',from:'booking_requests r JOIN booking_slots s ON s.id=r.slot_id JOIN places p ON p.slug=s.place_slug JOIN users u ON u.id=r.user_id',
      filters:[['s.place_slug=?',place],['s.business_id=?',access.businessId]],order:'updatedAt DESC,r.id DESC',defaultLimit:20
    });
    const slots=db.prepare("SELECT "+slotInfo+",s.capacity-"+occupancy+" AS available FROM booking_slots s WHERE s.place_slug=? AND s.business_id=? AND s.cancelled_at='' AND s.starts_at>? ORDER BY s.closed,startsAt,id LIMIT 100")
      .all(place,access.businessId,utcNow());
    const staff=access.role==='owner'?db.prepare('SELECT u.name,u.email,t.role FROM branch_staff t JOIN users u ON u.id=t.user_id WHERE t.place_slug=? AND t.business_id=? ORDER BY u.name').all(place,access.businessId):[];
    return {role:access.role,requests:rows,pagination,slots,staff};
  }

  function changeStaff(place,userId,body,validString,fail){
    const access=branch(place,userId,fail);
    if(access.role!=='owner')fail(403,'เฉพาะเจ้าของร้านจัดการสิทธิ์สาขาได้');
    const email=validString(body?.email,254,'Email',{required:true}).toLowerCase();
    const role=body?.role;
    if(![...roles,'remove'].includes(role))fail(400,'Invalid branch role');
    const target=db.prepare("SELECT id,status,email_verified FROM users WHERE email=?").get(email);
    if(!target||target.id===userId)fail(400,'เลือกบัญชี GoAround ของทีมสาขา');
    if(role==='remove')db.prepare('DELETE FROM branch_staff WHERE place_slug=? AND business_id=? AND user_id=?').run(place,access.businessId,target.id);
    else{
      if(target.status!=='active'||!target.email_verified)fail(400,'บัญชีที่จะเพิ่มต้องใช้งานได้และยืนยันอีเมลแล้ว');
      db.prepare('INSERT INTO branch_staff(place_slug,business_id,user_id,role) VALUES(?,?,?,?) ON CONFLICT(place_slug,business_id,user_id) DO UPDATE SET role=excluded.role').run(place,access.businessId,target.id,role);
    }
  }

  function createSlot(place,userId,body,validString,fail){
    const access=branch(place,userId,fail);
    if(access.role==='staff')fail(403,'ให้เจ้าของหรือผู้จัดการเพิ่มรอบ');
    const title=validString(body?.title,100,'Title',{required:true});
    const local=validString(body?.startsAt,16,'Start',{required:true});
    if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(local)||!dateISO(local.slice(0,10)))fail(400,'ระบุวันและเวลาไทย');
    const time=new Date(local+':00+07:00').toISOString();
    if(time<=utcNow())fail(400,'เลือกรอบในอนาคต');
    const capacity=Number(body?.capacity);
    if(!Number.isInteger(capacity)||capacity<1||capacity>100)fail(400,'จำนวนที่นั่งต้องอยู่ระหว่าง 1–100');
    const active=db.prepare('SELECT count(*) AS n FROM booking_slots WHERE place_slug=? AND business_id=? AND closed=0 AND starts_at>?').get(place,access.businessId,utcNow()).n;
    if(active>=50)fail(409,'สาขานี้มีรอบเปิดอยู่ครบ 50 รอบแล้ว');
    const id=randomUUID();
    db.prepare('INSERT INTO booking_slots(id,place_slug,business_id,title,starts_at,capacity) VALUES(?,?,?,?,?,?)').run(id,place,access.businessId,title,time,capacity);
    return id;
  }

  function closeSlot(place,userId,id,fail){
    const access=branch(place,userId,fail);
    if(access.role==='staff')fail(403,'ให้เจ้าของหรือผู้จัดการปิดรับจอง');
    const updated=db.prepare('UPDATE booking_slots SET closed=1 WHERE id=? AND place_slug=? AND business_id=?').run(id,place,access.businessId);
    if(!updated.changes)fail(404,'ไม่พบรอบ');
  }

  function book(userId,body,validString,fail){
    const id=validString(body?.slotId,36,'Slot',{required:true});
    const guests=Number(body?.guests);
    if(!Number.isInteger(guests)||guests<1||guests>20)fail(400,'จองได้ครั้งละ 1–20 คน');
    const note=validString(body?.note,400,'Note');
    return tx(()=>{
      const slot=findSlot.get(id);
      if(!slot||slot.closed||slot.startsAt<=utcNow())fail(404,'รอบนี้ปิดรับจองแล้ว');
      const valid=db.prepare("SELECT 1 FROM "+currentBranches+" WHERE o.place_slug=? AND b.id=? AND "+live).get(slot.place_slug,slot.business_id);
      if(!valid)fail(404,'ร้านยังไม่เปิดรับจอง');
      if(guests>slot.available)fail(409,'จำนวนที่เหลือไม่พอ');
      if(db.prepare("SELECT 1 FROM booking_requests WHERE slot_id=? AND user_id=? AND status IN ('pending','confirmed')").get(id,userId))fail(409,'คุณส่งคำขอรอบนี้แล้ว');
      const open=db.prepare("SELECT count(*) AS n FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id WHERE r.user_id=? AND r.status='pending' AND s.starts_at>?").get(userId,utcNow()).n;
      if(open>=15)fail(409,'คุณมีคำขอที่รออยู่ครบ 15 รายการแล้ว');
      const bookingId=randomUUID(),time=utcNow();
      db.prepare('INSERT INTO booking_requests(id,slot_id,user_id,guests,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
        .run(bookingId,id,userId,guests,note,time,time);
      notices.record(bookingId,'branch','requested',time);
      return {id:bookingId,status:'pending'};
    });
  }

  function cancel(id,userId,fail){
    return tx(()=>{
      const time=utcNow(),request=findRequest.get(id);
      if(!request||request.user_id!==userId)fail(404,'ไม่พบคำขอที่ยกเลิกได้');
      if(!['pending','confirmed'].includes(request.status)||request.starts_at<=time)fail(409,'คำขอนี้ไม่สามารถยกเลิกได้แล้ว');
      updateRequest.run('cancelled',time,'','guest',id);
      notices.record(id,'branch','guest_cancelled',time);
    });
  }

  function decision(place,userId,id,status,reason,fail){
    if(!['confirmed','declined','cancelled'].includes(status))fail(400,'เลือกผลการจองที่รองรับ');
    return tx(()=>{
      const time=utcNow(),access=branch(place,userId,fail),request=findRequest.get(id);
      if(!request||request.place_slug!==place||request.business_id!==access.businessId)fail(404,'ไม่พบคำขอของสาขานี้');
      const expected=status==='cancelled'?'confirmed':'pending';
      if(request.starts_at<=time||request.status!==expected)fail(409,'คำขอนี้เปลี่ยนสถานะไม่ได้หรือเริ่มรอบไปแล้ว');
      if(status==='confirmed'&&findSlot.get(request.slot_id).available<request.guests)fail(409,'จำนวนที่เหลือไม่พอ');
      const cancelledBy=status==='cancelled'?'branch':'';
      updateRequest.run(status,time,reason,cancelledBy,id);
      notices.record(id,'guest',cancelledBy?'branch_cancelled':status,time,reason);
    });
  }

  function cancelRound(place,userId,id,reason,fail){
    return tx(()=>{
      const time=utcNow(),access=branch(place,userId,fail),slot=findSlot.get(id);
      if(access.role==='staff')fail(403,'ให้เจ้าของหรือผู้จัดการยกเลิกรอบ');
      if(!slot||slot.place_slug!==place||slot.business_id!==access.businessId)fail(404,'ไม่พบรอบของสาขานี้');
      if(slot.cancelledAt||slot.startsAt<=time)fail(409,'รอบนี้ยกเลิกแล้วหรือเริ่มไปแล้ว');
      db.prepare('UPDATE booking_slots SET closed=1,cancelled_at=? WHERE id=?').run(time,id);
      const active=db.prepare("SELECT id FROM booking_requests WHERE slot_id=? AND status IN ('pending','confirmed')").all(id);
      for(const request of active){
        updateRequest.run('cancelled',time,reason,'branch',request.id);
        notices.record(request.id,'guest','round_cancelled',time,reason);
      }
      return {cancelledRequests:active.length};
    });
  }

  function accountExport(userId){
    return db.prepare('SELECT '+requestInfo+',s.place_slug AS placeId FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id JOIN places p ON p.slug=s.place_slug WHERE r.user_id=? ORDER BY r.created_at').all(userId);
  }

  return {publicSlots,myBookings,myBranches,manage,changeStaff,createSlot,closeSlot,book,cancel,decision,cancelRound,accountExport,
    listNotices:notices.list,markNoticeRead:notices.markRead};
}

module.exports={createReservations};
