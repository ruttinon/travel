'use strict';

const byId=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const manager=params.get('manage')==='1';
const place=params.get('place');
const branchList=byId('booking-branch-list');
const slotForm=byId('booking-add-slot');
const staffForm=byId('booking-add-staff');
const notice=byId('booking-status');
const base='/api/bookings';
const labels={pending:'รอร้านตอบ',confirmed:'ยืนยันแล้ว',declined:'ร้านปฏิเสธ',cancelled:'ยกเลิกแล้ว',expired:'หมดเวลา',owner:'เจ้าของร้าน',manager:'ผู้จัดการ',staff:'พนักงาน'};
const noticeLabels={
  requested:'มีคำขอจองใหม่',confirmed:'ร้านยืนยันการจองแล้ว',declined:'ร้านปฏิเสธคำขอจอง',
  guest_cancelled:'นักท่องเที่ยวยกเลิกการจอง',branch_cancelled:'ร้านยกเลิกการจอง',
  round_cancelled:'ร้านยกเลิกรอบ',expired:'คำขอจองหมดเวลา'
};
const reasonDialog=byId('booking-reason');
const reasonInput=reasonDialog.querySelector('[name=reason]');
const noticeDetails=byId('booking-notices');
const markAll=byId('booking-mark-all');
const thaiClock=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'short'});
let pageRequest=0,requestPage=1,noticePage=1,noticeRequest=0,noticeThrough=0,refreshing=false;
const rendered=new Map();

function node(tag,text,className){
  const el=document.createElement(tag);
  el.textContent=text;
  if(className)el.className=className;
  return el;
}

function button(label,action){
  const el=node('button',label,'btn');
  el.type='button';
  el.addEventListener('click',async ()=>{
    el.disabled=true;
    try{await action();}
    catch(error){showError(error);}
    finally{el.disabled=false;}
  });
  return el;
}

function showError(error){
  notice.textContent=error.message;
  if(error.status===401){
    const link=node('a','เข้าสู่ระบบ');
    link.href='/login.html?'+new URLSearchParams({next:location.pathname+location.search});
    notice.append(' ',link);
  }
}

async function request(suffix,body){
  const response=await fetch(base+suffix,{
    cache:'no-store',method:body?'POST':'GET',
    ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  });
  const result=await response.json();
  if(!response.ok){
    const error=new Error(response.status===401?'กรุณาเข้าสู่ระบบก่อน':result.error||'เชื่อมต่อไม่สำเร็จ');
    error.status=response.status;
    throw error;
  }
  return result;
}

function renderChanged(key,value,render){
  const stamp=JSON.stringify(value);
  if(rendered.get(key)!==stamp){
    rendered.set(key,stamp);
    render();
  }
}

function readReason(hint){
  if(reasonDialog.open)return Promise.resolve(null);
  reasonInput.value='';
  reasonInput.setCustomValidity('');
  reasonDialog.returnValue='';
  byId('booking-reason-hint').textContent=hint;
  reasonDialog.showModal();
  reasonInput.focus();
  return new Promise(resolve=>{
    reasonDialog.addEventListener('close',()=>{
      resolve(reasonDialog.returnValue==='confirm'?reasonInput.value.trim():null);
    },{once:true});
  });
}

reasonInput.addEventListener('input',()=>reasonInput.setCustomValidity(''));
reasonDialog.querySelector('form').addEventListener('submit',event=>{
  if(event.submitter?.value==='confirm'&&!reasonInput.value.trim()){
    event.preventDefault();
    reasonInput.setCustomValidity('กรุณาระบุเหตุผลการยกเลิก');
    reasonInput.reportValidity();
  }
});

function renderNotices(result){
  const list=byId('booking-notice-list');
  list.replaceChildren();
  if(!result.notices.length)list.append(node('p','ยังไม่มีการแจ้งเตือน'));
  for(const item of result.notices){
    const row=node('div','','booking-item');
    if(!item.read)row.dataset.unread='';
    row.append(node('strong',noticeLabels[item.kind]),
      node('p',[item.title,item.placeName,thaiClock.format(new Date(item.createdAt))].join(' · '),'booking-notice-meta'));
    if(item.reason)row.append(node('p','เหตุผล '+item.reason));
    const actions=node('div','','booking-actions');
    const link=node('a',item.audience==='branch'?'ดูการจองของสาขา':'ดูการจองของฉัน');
    link.href=item.audience==='branch'?'/booking.html?'+new URLSearchParams({manage:'1',branch:item.placeId}):'/booking.html';
    actions.append(link);
    if(!item.read)actions.append(button('ทำเครื่องหมายว่าอ่านแล้ว',async()=>{
      await request('/notices/read',{id:item.id});
      await loadNotices();
    }));
    row.append(actions);
    list.append(row);
  }
  const {page,pages,total}=result.pagination;
  const panel=byId('booking-notice-pages');
  panel.replaceChildren(node('span','หน้า '+page+' / '+pages+' · '+total+' รายการ'));
  if(page>1)panel.append(button('ก่อนหน้า',()=>loadNotices(page-1)));
  if(page<pages)panel.append(button('ถัดไป',()=>loadNotices(page+1)));
}

async function loadNotices(page=noticePage,{quiet=false}={}){
  const version=++noticeRequest;
  try{
    const result=await request('/notices?'+new URLSearchParams({page,...(!noticeDetails.open?{summary:'1'}:{})}));
    if(version!==noticeRequest)return;
    noticeThrough=result.through;
    const badge=byId('booking-unread');
    badge.hidden=!result.unread;
    const label=result.unread?result.unread+' ยังไม่ได้อ่าน':'';
    if(badge.textContent!==label)badge.textContent=label;
    markAll.hidden=!result.unread;
    byId('booking-notice-panel').hidden=false;
    byId('booking-notices-status').textContent='';
    if(result.notices){
      noticePage=result.pagination.page;
      renderChanged('notices',result,()=>renderNotices(result));
    }
  }catch(error){
    if(version!==noticeRequest)return;
    if(error.status===401||error.status===403){
      byId('booking-notice-panel').hidden=true;
      rendered.delete('notices');
    }else if(!quiet){
      byId('booking-notice-panel').hidden=false;
      byId('booking-notices-status').textContent='โหลดการแจ้งเตือนไม่สำเร็จ';
    }
  }
}
noticeDetails.addEventListener('toggle',()=>{if(noticeDetails.open)loadNotices();});
markAll.addEventListener('click',async()=>{
  if(!noticeThrough)return;
  markAll.disabled=true;
  try{
    await request('/notices/read',{through:noticeThrough});
    await loadNotices();
  }catch(error){showError(error);}
  finally{markAll.disabled=false;}
});

function renderSlots(slots,role,branch){
  const list=byId('booking-slots');
  list.replaceChildren();
  if(!slots.length)list.append(node('p',role?'ยังไม่มีรอบที่กำหนดไว้':'ยังไม่มีรอบที่เปิดรับ'));
  for(const slot of slots){
    const row=node('div','','booking-item');
    const date=thaiClock.format(new Date(slot.startsAt));
    row.append(node('strong',slot.title),node('p',date+' · '+(slot.closed?'ปิดรับคำขอใหม่':'เหลือ '+slot.available+' ที่')));
    if(role&&role!=='staff'){
      const actions=node('div','','booking-actions');
      if(!slot.closed)actions.append(button('ปิดรับรอบนี้',async()=>{
        if(!confirm('ปิดรับคำขอใหม่สำหรับรอบนี้ใช่ไหม?'))return;
        await request('/manage/'+branch+'/close',{id:slot.id});
        notice.textContent='ปิดรับคำขอใหม่แล้ว';
        await loadManaged(requestPage);
      }));
      actions.append(button('ยกเลิกรอบ',async()=>{
        const reason=await readReason('คำขอที่รอตอบและรายการที่ยืนยันแล้วในรอบนี้จะถูกยกเลิก');
        if(!reason)return;
        const result=await request('/manage/'+branch+'/cancel-round',{id:slot.id,reason});
        notice.textContent='ยกเลิกรอบแล้ว · '+result.cancelledRequests+' รายการ';
        await loadManaged(requestPage);
      }));
      row.append(actions);
    }else if(!role&&slot.available>0){
      const form=document.createElement('form');
      const count=node('label','จำนวนคน');
      const guests=document.createElement('input');
      Object.assign(guests,{name:'guests',type:'number',min:1,max:Math.min(20,slot.available),value:1,required:true});
      count.append(guests);
      const message=node('label','หมายเหตุถึงร้าน');
      const note=document.createElement('input');
      Object.assign(note,{name:'note',maxLength:400});
      message.append(note);
      const submit=node('button','ส่งคำขอจอง','btn');
      submit.type='submit';
      form.append(count,message,submit);
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        submit.disabled=true;
        try{
          await request('',{slotId:slot.id,guests:Number(guests.value),note:note.value});
          const link=node('a','ติดตามสถานะใน การจองของฉัน');
          link.href='/booking.html';
          row.replaceChildren(node('strong','ส่งคำขอแล้ว · รอร้านยืนยัน'),node('p',''),link);
        }catch(error){showError(error);}
        finally{submit.disabled=false;}
      });
      row.append(form);
    }
    list.append(row);
  }
}

function renderRequests(result,branch,nextPage){
  byId('booking-requests-card').hidden=false;
  const list=byId('booking-requests');
  list.replaceChildren();
  if(!result.requests.length)list.append(node('p','ยังไม่มีคำขอจอง'));
  for(const item of result.requests){
    const row=node('div','','booking-item');
    row.append(node('strong',item.title),node('p',
      [branch?item.guestName:item.name,thaiClock.format(new Date(item.startsAt)),item.guests+' คน',labels[item.status]].filter(Boolean).join(' · ')));
    if(item.note)row.append(node('p',item.note));
    if(item.cancelledBy==='branch')row.append(node('p','ร้านยกเลิกการจอง'));
    if(branch&&item.cancelledBy==='guest')row.append(node('p','นักท่องเที่ยวยกเลิกการจอง'));
    if(item.reason)row.append(node('p','เหตุผล '+item.reason));
    if(item.status==='expired')row.append(node('p','ถึงเวลาเริ่มรอบแล้วโดยที่ร้านยังไม่ได้ยืนยัน'));
    if(new Date(item.startsAt).getTime()>Date.now()){
      const actions=node('div','','booking-actions');
      if(branch&&item.status==='pending'){
        for(const [action,label] of [['confirmed','ยืนยัน'],['declined','ปฏิเสธ']]){
          actions.append(button(label,async()=>{
            await request('/manage/'+branch+'/decision',{id:item.id,status:action});
            notice.textContent='บันทึกผลแล้ว';
            await loadManaged(result.pagination.page);
          }));
        }
      }else if(branch&&item.status==='confirmed'){
        actions.append(button('ยกเลิกการจอง',async()=>{
          const reason=await readReason('นักท่องเที่ยวจะเห็นเหตุผลนี้ และที่นั่งจะกลับมาเปิดจอง');
          if(!reason)return;
          await request('/manage/'+branch+'/decision',{id:item.id,status:'cancelled',reason});
          notice.textContent='ยกเลิกการจองและคืนที่นั่งแล้ว';
          await loadManaged(result.pagination.page);
        }));
      }else if(!branch&&['pending','confirmed'].includes(item.status)){
        actions.append(button('ยกเลิกคำขอ',async()=>{
          if(!confirm('ต้องการยกเลิกคำขอจองนี้ใช่ไหม?'))return;
          await request('/'+item.id+'/cancel',{});
          notice.textContent='ยกเลิกแล้ว';
          await loadMine(result.pagination.page);
        }));
      }
      row.append(actions);
    }
    list.append(row);
  }
  const {page,pages,total}=result.pagination;
  const panel=byId('booking-pages');
  panel.replaceChildren(node('span','หน้า '+page+' / '+pages+' · '+total+' รายการ'));
  if(page>1)panel.append(button('ก่อนหน้า',()=>nextPage(page-1)));
  if(page<pages)panel.append(button('ถัดไป',()=>nextPage(page+1)));
}

function renderStaff(entries,branch){
  const list=byId('booking-staff');
  list.replaceChildren();
  for(const staff of entries){
    const row=node('div','','booking-item');
    row.append(node('p',staff.name+' · '+staff.email+' · '+labels[staff.role]));
    row.append(button('ถอนสิทธิ์',async()=>{
      if(!confirm('ถอนสิทธิ์บัญชีนี้จากสาขาที่เลือกใช่ไหม?'))return;
      await request('/manage/'+branch+'/staff',{email:staff.email,role:'remove'});
      notice.textContent='ถอนสิทธิ์แล้ว';
      await loadManaged();
    }));
    list.append(row);
  }
}

async function loadManaged(page=1,{quiet=false}={}){
  const version=++pageRequest;
  const branch=branchList.value;
  if(!branch)return;
  try{
    const result=await request('/manage/'+branch+'?page='+page);
    if(version!==pageRequest)return;
    requestPage=result.pagination.page;
    byId('booking-role').textContent='สิทธิ์ของคุณ · '+labels[result.role];
    byId('booking-slots-card').hidden=false;
    byId('booking-requests-card').hidden=false;
    byId('booking-staff-card').hidden=result.role!=='owner';
    slotForm.hidden=result.role==='staff';
    renderChanged('slots',[branch,result.role,result.slots],()=>renderSlots(result.slots,result.role,branch));
    renderChanged('requests',[branch,result.requests,result.pagination],()=>renderRequests(result,branch,loadManaged));
    renderChanged('staff',[branch,result.staff],()=>renderStaff(result.staff,branch));
  }catch(error){
    if(version!==pageRequest)return;
    if(error.status===401||error.status===403||error.status===404){
      byId('booking-slots-card').hidden=byId('booking-staff-card').hidden=byId('booking-requests-card').hidden=true;
    }
    if(!quiet)showError(error);
  }
}

async function loadMine(page=1,{quiet=false}={}){
  const version=++pageRequest;
  try{
    const result=await request('?page='+page);
    if(version!==pageRequest)return;
    requestPage=result.pagination.page;
    byId('booking-requests-card').hidden=false;
    renderChanged('requests',[result.requests,result.pagination],()=>renderRequests(result,null,loadMine));
  }catch(error){
    if(version!==pageRequest)return;
    if(error.status===401||error.status===403)byId('booking-requests-card').hidden=true;
    if(!quiet)showError(error);
  }
}

async function refresh(){
  if(document.hidden||reasonDialog.open||refreshing)return;
  refreshing=true;
  try{
    const updates=[loadNotices(noticePage,{quiet:true})];
    if(manager&&branchList.value)updates.push(loadManaged(requestPage,{quiet:true}));
    else if(!manager&&!place)updates.push(loadMine(requestPage,{quiet:true}));
    await Promise.all(updates);
  }finally{refreshing=false;}
}

for(const [form,action,message] of [[slotForm,'slot','เปิดรอบแล้ว'],[staffForm,'staff','บันทึกสิทธิ์แล้ว']]){
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=event.submitter;
    submit.disabled=true;
    try{
      await request('/manage/'+branchList.value+'/'+action,Object.fromEntries(new FormData(form)));
      form.reset();
      notice.textContent=message;
      await loadManaged();
    }catch(error){showError(error);}
    finally{submit.disabled=false;}
  });
}

branchList.addEventListener('change',()=>{
  slotForm.reset();
  staffForm.reset();
  byId('booking-slots-card').hidden=byId('booking-staff-card').hidden=byId('booking-requests-card').hidden=true;
  loadManaged();
});

async function start(){
  if(manager){
    byId('booking-title').textContent='จัดการรอบจองและทีมสาขา';
    byId('booking-slots-title').textContent='รอบที่กำหนดไว้';
    const {branches}=await request('/manage');
    if(!branches.length){
      notice.textContent='ยังไม่มีสาขาที่เปิดให้จัดการ เมื่อร้านเผยแพร่สถานที่แล้วหรือเจ้าของเพิ่มสิทธิ์ คุณจะเห็นสาขาที่นี่';
      return;
    }
    for(const branch of branches)branchList.add(new Option(branch.name,branch.placeId));
    const requested=params.get('branch');
    if(branches.some(branch=>branch.placeId===requested))branchList.value=requested;
    byId('booking-branch').hidden=false;
    await loadManaged();
  }else if(place){
    const {name,slots}=await request('/slots?'+new URLSearchParams({place}));
    byId('booking-title').textContent='ขอจอง · '+name;
    byId('booking-slot-hint').textContent='เวลาไทย · ส่งคำขอให้ร้านยืนยัน และติดตามได้จากการจองของฉัน';
    byId('booking-slots-card').hidden=false;
    renderSlots(slots);
  }else await loadMine();
}

start().catch(showError);
loadNotices();
window.addEventListener('focus',refresh);
document.addEventListener('visibilitychange',refresh);
setInterval(refresh,10000);
