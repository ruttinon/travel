'use strict';

const admin=new URLSearchParams(location.search).has('admin');
const base='/api/'+(admin?'admin':'business')+'/promotions';
const content=document.querySelector('#content');
const statusLine=document.querySelector('#status');
const dialog=document.querySelector('#actionDialog');
const money=new Intl.NumberFormat('th-TH',{style:'currency',currency:'THB'});
const dateTime=new Intl.DateTimeFormat('th-TH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Bangkok'});
const paymentLabels={awaiting_payment:'รอชำระ',payment_review:'รอตรวจยอด',paid:'รับชำระแล้ว',cancelled:'ยกเลิก',refunded:'คืนเงินแล้ว'};
const adLabels={review:'รอตรวจเนื้อหา',approved:'อนุมัติแล้ว',rejected:'ปิดโฆษณา'};
let filter='open';
let orderPage=1;
let orderQuery='';

function el(tag,text,className){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(className)node.className=className;
  return node;
}

function link(text,href){
  const node=el('a',text);
  node.href=href;
  return node;
}

function button(text,click,secondary=false){
  const node=el('button',text,secondary?'secondary':'');
  node.type='button';
  node.addEventListener('click',()=>{
    Promise.resolve().then(()=>click(node)).catch(error=>report(error.message));
  });
  return node;
}

function field(form,label,name,options={}){
  const wrapper=el('label',label,options.type==='checkbox'?'check':'');
  const control=el(options.choices?'select':options.multiline?'textarea':'input');
  const {choices,multiline,value,...attributes}=options;
  Object.assign(control,{name,...attributes});
  if(choices)for(const [id,text] of choices)control.add(new Option(text,id));
  if(value!=null)control.value=value;
  if(options.type==='checkbox')wrapper.prepend(control);
  else wrapper.append(control);
  form.append(wrapper);
  return control;
}

function section(parent,title){
  const region=el('section');
  region.append(el('h2',title));
  parent.append(region);
  return region;
}

function formSubmit(form,text,run){
  const submit=el('button',text);
  submit.type='submit';
  form.append(submit);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    submit.disabled=true;
    const body=Object.fromEntries(new FormData(form));
    try{await run(body);}
    catch(error){report(error.message);}
    finally{submit.disabled=false;}
  });
}

function report(message=''){
  statusLine.textContent=message;
  const notice=dialog.querySelector('[role="alert"]');
  if(notice)notice.textContent=message;
}

async function request(path='',method='GET',body){
  const response=await fetch(base+path,{method,cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  if(!response.ok)throw new Error(response.status===401?'เข้าสู่ระบบด้วยบัญชีที่ใช้จัดการโปรโมตร้านก่อน':data.error||'ทำรายการไม่สำเร็จ');
  return data;
}

async function update(path,body,message,method='POST'){
  await request(path,method,body);
  if(dialog.open)dialog.close();
  report(message);
  await load();
}

function displayDate(value){
  return value?dateTime.format(new Date(value)):'—';
}

function showDialog(title){
  const heading=el('h2',title);
  heading.id='dialogTitle';
  const notice=el('p','','status');
  notice.setAttribute('role','alert');
  const body=el('div');
  const actions=el('div','','actions');
  actions.append(button('ปิด',()=>dialog.close(),true));
  dialog.replaceChildren(heading,notice,body,actions);
  dialog.showModal();
  return {body,actions};
}

function paymentForm(parent,order){
  const form=el('form');
  field(form,'เลขอ้างอิงที่แสดงในรายการโอน','reference',{required:true,minLength:5,maxLength:80});
  field(form,'วันและเวลาโอนตามเวลาไทย','transferTime',{type:'datetime-local',required:true});
  formSubmit(form,'ส่งข้อมูลให้แอดมินตรวจยอด',body=>update('/orders/'+order.id+'/payment',body,'ส่งข้อมูลโอนแล้ว แอดมินจะตรวจยอดที่เข้าบัญชี'));
  parent.append(form);
}

async function showQR(order){
  const payment=await request('/orders/'+order.id+'/qr');
  const {body}=showDialog('สแกนพร้อมเพย์');
  body.append(el('p',money.format(Number(payment.amount)),'money'),
    el('p','บัญชีที่ตั้งไว้ '+payment.receiverLabel+' · เบอร์ลงท้าย '+payment.recipientLast4),
    el('p','ตรวจชื่อผู้รับและยอดในแอปธนาคารก่อนยืนยัน เมื่อโอนแล้วให้ส่งเลขอ้างอิงและเวลาโอนที่คำสั่งซื้อนี้','muted'));
  const img=el('img',null,'qr');
  img.alt='คิวอาร์พร้อมเพย์ยอด '+payment.amount+' บาท';
  if(/^data:image\/gif;base64,[a-z0-9+/=]+$/i.test(payment.qr))img.src=payment.qr;
  body.append(img);
}

async function showReceipt(order){
  const {receipt}=await request('/orders/'+order.id+'/receipt');
  const {body,actions}=showDialog('หลักฐานการรับชำระเงิน');
  const details=el('dl');
  for(const [title,value] of [
    ['เลขที่',receipt.number],['ผู้รับเงิน',receipt.receiverLabel],['ผู้ซื้อ',receipt.businessName],
    ['สถานที่',receipt.placeName],['แพ็กเกจ',receipt.packageName],['ยอดรับชำระ',money.format(Number(receipt.amount))],
    ['เลขอ้างอิง',receipt.bankReference],['ตรวจรับเมื่อ',displayDate(receipt.paidAt)],
    ...(receipt.refundAt?[['บันทึกคืนเงิน',displayDate(receipt.refundAt)]]:[])
  ])details.append(el('dt',title),el('dd',value));
  body.append(details,el('p','เอกสารยืนยันการรับชำระค่าโปรโมตจาก GoAround','muted'));
  actions.prepend(button('พิมพ์หรือบันทึก PDF',()=>window.print()));
  document.body.classList.add('print-receipt');
}

function ownerActions(actions,order){
  if(order.paymentState==='awaiting_payment'){
    if(order.adState!=='rejected')actions.append(button('แสดง QR พร้อมเพย์',()=>showQR(order)));
    actions.append(button('ส่งรายละเอียดหลังโอน',()=>{
      const {body}=showDialog('ส่งรายละเอียดการชำระเงิน');
      paymentForm(body,order);
    },true));
    if(!order.bankReference)actions.append(button('ยกเลิกคำสั่งซื้อ',()=>{
      const {body,actions}=showDialog('ยกเลิกคำสั่งซื้อ');
      body.append(el('p','ยกเลิกได้เมื่อยังไม่ได้โอนเงิน'));
      actions.prepend(button('ยืนยันการยกเลิก',()=>update('/orders/'+order.id+'/cancel',{},'ยกเลิกคำสั่งซื้อแล้ว')));
    },true));
  }
  if(order.paidAt)actions.append(button('ดูหลักฐานการรับชำระ',()=>showReceipt(order),true));
}

function adminDecision(order,action,title){
  const {body}=showDialog(title);
  const form=el('form');
  const bank=action==='verify_payment'||action==='refund';
  body.append(el('p',order.placeName+' · '+money.format(Number(order.amount))));
  if(bank){
    if(action==='verify_payment')body.append(el('p','เลขอ้างอิงที่ร้านส่ง '+order.bankReference+' · '+displayDate(order.transferTime)));
    field(form,'เลขอ้างอิงจากบัญชีธนาคาร','reference',{required:true,minLength:5,maxLength:80});
    field(form,'ยอดที่ตรวจจากบัญชี (บาท)','amount',{required:true,inputMode:'decimal'});
    field(form,action==='refund'?'ตรวจรายการคืนเงินเต็มยอดจากบัญชีแล้ว':'ตรวจยอดเงินเข้าจากบัญชีแล้ว','bankChecked',{type:'checkbox',required:true});
  }
  if(action==='approve_ad'){
    field(form,'หัวข้อโฆษณา','headline',{value:order.headline,required:true,maxLength:100});
    field(form,'ข้อความโฆษณา','message',{value:order.message,multiline:true,maxLength:240});
  }
  field(form,'หมายเหตุ','note',{multiline:true,maxLength:300,required:action.startsWith('reject_')});
  formSubmit(form,title,values=>update('/orders/'+order.id,{...values,action,bankChecked:values.bankChecked==='on'},'บันทึกคำสั่งซื้อแล้ว'));
  body.append(form);
}

function adminActions(actions,order){
  const commands=[];
  if(order.paymentState==='payment_review')commands.push(['verify_payment','ยืนยันยอดเข้าบัญชี'],['reject_payment','ส่งรายละเอียดกลับ']);
  if(!['cancelled','refunded'].includes(order.paymentState)){
    if(order.adState==='review')commands.push(['approve_ad','ตรวจและอนุมัติโฆษณา']);
    if(order.adState!=='rejected')commands.push(['reject_ad','ปิดโฆษณา']);
  }
  if(order.paymentState==='paid'&&order.adState==='rejected')commands.push(['refund','บันทึกคืนเงิน']);
  for(const [action,title] of commands)actions.append(button(title,()=>adminDecision(order,action,title),actions.children.length>0));
  if(order.paidAt)actions.append(button('ดูหลักฐานการรับชำระ',()=>showReceipt(order),true));
}

function orderCard(order){
  const card=el('article',null,'entry');
  const actions=el('div','','actions');
  card.append(el('h3',order.headline),el('p',order.placeName+' · '+order.packageName+' · '+money.format(Number(order.amount))),
    el('p',paymentLabels[order.paymentState]+' · '+adLabels[order.adState],'money'),
    el('p','สร้างคำสั่งซื้อ '+displayDate(order.createdAt),'muted'));
  if(order.message)card.append(el('p',order.message));
  if(admin)card.append(el('p','บัญชีร้าน '+order.businessName+' · ผู้รับ '+order.receiverLabel+' '+order.recipientLast4,'muted'));
  if(order.startsAt)card.append(el('p','ช่วงโปรโมต '+displayDate(order.startsAt)+' – '+displayDate(order.endsAt)));
  if(order.paymentNote)card.append(el('p','หมายเหตุการชำระ '+order.paymentNote));
  if(order.adNote)card.append(el('p','หมายเหตุโฆษณา '+order.adNote));
  if(admin)adminActions(actions,order);
  else ownerActions(actions,order);
  if(actions.children.length)card.append(actions);
  return card;
}

function renderOrders(data){
  const panel=section(content,'คำสั่งซื้อโปรโมต');
  if(admin){
    const search=el('form',null,'search-group');
    field(search,'แสดงคำสั่งซื้อ','scope',{choices:[
      ['open','ต้องดำเนินการ'],['payment_review','รอตรวจยอด'],['paid','รับชำระแล้ว'],['all','ประวัติทั้งหมด']
    ],value:filter});
    field(search,'ค้นหาชื่อร้านหรือเลขอ้างอิง','q',{type:'search',maxLength:160,value:orderQuery});
    formSubmit(search,'ค้นหาคำสั่งซื้อ',async values=>{
      filter=values.scope;
      orderQuery=values.q;
      orderPage=1;
      await load();
    });
    panel.append(search);
  }
  if(!data.orders.length)panel.append(el('p','ยังไม่มีรายการในสถานะนี้','muted'));
  for(const order of data.orders)panel.append(orderCard(order));
  if(data.pagination.pages>1){
    const {page,pages}=data.pagination;
    const buttons=el('div','','actions');
    const go=async target=>{orderPage=target;await load();};
    if(page>1)buttons.append(button('ก่อนหน้า',()=>go(page-1),true));
    buttons.append(el('span','หน้า '+page+' / '+pages));
    if(page<pages)buttons.append(button('ถัดไป',()=>go(page+1),true));
    panel.append(buttons);
  }
}

function ownerCheckout(data){
  const panel=section(content,'ซื้อโปรโมตร้าน');
  if(!data.places.length){
    panel.append(el('p','ยืนยันอีเมลและยื่นขอสิทธิ์ดูแลร้าน เมื่อทีมงานอนุมัติและเผยแพร่แล้ว ร้านจะแสดงในหน้านี้'),link('จัดการสิทธิ์ร้าน','/business.html'));
    return;
  }
  if(!data.available||!data.packages.length){
    panel.append(el('p','ยังไม่มีแพ็กเกจที่เปิดขาย','muted'));
    return;
  }
  panel.append(el('p','เลือกแพ็กเกจเพื่อแสดงร้านบนหน้าเที่ยวในพื้นที่ที่มีป้าย “โฆษณา” หลังรับชำระและอนุมัติเนื้อหา'));
  const form=el('form');
  field(form,'ร้านที่ต้องการโปรโมต','placeId',{choices:data.places.map(p=>[p.id,p.name]),required:true});
  const packages=field(form,'แพ็กเกจ','packageId',{choices:data.packages.map(p=>[p.id,p.name+' · '+money.format(Number(p.amount))+' / '+p.durationDays+' วัน']),required:true});
  const details=el('p','','muted');
  const describe=()=>{details.textContent=data.packages.find(p=>p.id===packages.value)?.description||'';};
  packages.addEventListener('change',describe);
  describe();
  form.append(details);
  field(form,'หัวข้อโฆษณา (เว้นว่างเพื่อใช้ชื่อร้าน)','headline',{maxLength:100});
  field(form,'ข้อความโฆษณา','message',{multiline:true,maxLength:240});
  field(form,'วันเริ่มโฆษณาที่ต้องการ (ถ้ามี)','startDate',{type:'date'});
  formSubmit(form,'สร้างคำสั่งซื้อ',body=>update('',body,'สร้างคำสั่งซื้อแล้ว เปิด QR จากรายการด้านล่าง'));
  panel.append(form);
}

function adminSetup(data){
  const payouts=section(content,'บัญชีรับเงินพร้อมเพย์');
  if(!data.enabled)payouts.append(el('p','ระบบรับชำระค่าโปรโมตปิดอยู่ในสภาพแวดล้อมนี้','muted'));
  payouts.append(el('p',data.recipientLast4?'เบอร์ปัจจุบัน '+data.recipientLast4+' · การเปลี่ยนบัญชีจะใช้กับคำสั่งซื้อใหม่':'ตั้งเบอร์ที่ผูกพร้อมเพย์สำหรับรับชำระเงิน','muted'));
  const settings=el('form');
  field(settings,'ชื่อผู้รับเงินที่แสดงให้ร้าน','receiverLabel',{value:data.receiverLabel,required:true,maxLength:100});
  field(settings,data.recipientLast4?'เบอร์พร้อมเพย์ใหม่ (เว้นว่างเพื่อใช้เบอร์เดิม)':'เบอร์พร้อมเพย์','phone',{type:'tel',required:!data.recipientLast4,maxLength:20,autocomplete:'off'});
  formSubmit(settings,'บันทึกบัญชีรับเงิน',body=>update('/settings',body,'บันทึกบัญชีรับเงินแล้ว'));
  payouts.append(settings);

  const panel=section(content,'แพ็กเกจและราคา');
  const editButton=pack=>button('แก้ไข '+pack.name,()=>editPackage(pack),true);
  panel.append(button('เพิ่มแพ็กเกจ',()=>editPackage()));
  if(!data.packages.length)panel.append(el('p','ยังไม่มีแพ็กเกจ','muted'));
  for(const pack of data.packages){
    const entry=el('article',null,'entry');
    entry.append(el('h3',pack.name),el('p',money.format(Number(pack.amount))+' · '+pack.durationDays+' วัน · '+(pack.active?'เปิดขาย':'ปิดขาย')));
    if(pack.description)entry.append(el('p',pack.description));
    entry.append(editButton(pack));
    panel.append(entry);
  }
}

function editPackage(pack){
  const {body}=showDialog(pack?'แก้ไขแพ็กเกจ':'เพิ่มแพ็กเกจ');
  const form=el('form');
  field(form,'ชื่อแพ็กเกจ','name',{required:true,maxLength:90,value:pack?.name});
  field(form,'รายละเอียด','description',{multiline:true,maxLength:240,value:pack?.description});
  field(form,'ราคา (บาท)','amount',{required:true,inputMode:'decimal',value:pack?.amount});
  field(form,'ระยะเวลา (วัน)','durationDays',{type:'number',required:true,min:1,max:90,value:pack?.durationDays});
  field(form,'เปิดขาย','active',{type:'checkbox',checked:pack?.active??false});
  formSubmit(form,'บันทึกแพ็กเกจ',values=>update('/packages'+(pack?'/'+pack.id:''),{...values,active:values.active==='on'},'บันทึกแพ็กเกจแล้ว',pack?'PUT':'POST'));
  body.append(form);
}

function render(data){
  content.replaceChildren();
  if(admin){
    renderOrders(data);
    adminSetup(data);
  }else{
    ownerCheckout(data);
    renderOrders(data);
  }
}

async function load(){
  const params=new URLSearchParams({page:String(orderPage),scope:admin?filter:'all',q:orderQuery});
  const data=await request('?'+params);
  orderPage=data.pagination.page;
  render(data);
}

dialog.addEventListener('close',()=>document.body.classList.remove('print-receipt'));

if(admin){
  document.querySelector('#title').textContent='จัดการโปรโมตร้าน';
  const back=document.querySelector('#back');
  back.textContent='กลับแดชบอร์ดแอดมิน';
  back.href='/admin.html';
}

load().then(()=>report()).catch(error=>{
  report(error.message);
  content.append(link('ไปที่หน้าเข้าสู่ระบบ',admin?'/admin.html':'/login.html'));
});
