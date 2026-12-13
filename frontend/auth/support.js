'use strict';

const team=new URLSearchParams(location.search).get('team')==='1';
const base=team?'/api/admin/support/cases':'/api/support/cases';
const get=id=>document.getElementById(id);
const notice=get('support-status');
const newForm=get('case-create-form');
const replyForm=get('case-reply-form');
const stateNames={open:'รอทีมตอบ',waiting:'รอผู้ส่งตอบ',closed:'ปิดเรื่องแล้ว'};
let selected=null, listRequest=0, detailRequest=0;

if(team){
  get('support-title').textContent='คิวเรื่องติดต่อ';
  get('case-library-title').textContent='เรื่องที่ส่งถึงทีม';
  get('support-back').href='/admin.html';
  get('support-back').textContent='กลับหลังบ้าน';
  get('case-status-control').hidden=false;
}else{
  replyForm.elements.message.required=true;
}

function element(tag,text){
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}

function button(label,action){
  const node=element('button',label);
  node.type='button';
  node.className='btn';
  node.addEventListener('click',action);
  return node;
}

function statusText(error){
  notice.textContent=error.message;
  if(error.status===401){
    const link=element('a',team?'เข้าสู่ระบบแอดมิน':'เข้าสู่ระบบ');
    link.href=team?'/admin.html':'/login.html?next=%2Fsupport.html';
    notice.append(' ',link);
  }
}

async function request(path='',body){
  const response=await fetch(base+path,{
    method:body?'POST':'GET',cache:'no-store',
    ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  });
  const data=await response.json();
  if(!response.ok){
    const error=new Error(response.status===401?'กรุณาเข้าสู่ระบบก่อน':data.error||'เชื่อมต่อไม่สำเร็จ');
    error.status=response.status;
    throw error;
  }
  return data;
}

async function load(page=1){
  const version=++listRequest;
  try{
    const params=new URLSearchParams({page,status:get('case-filter').value});
    const {cases,pagination}=await request('?'+params);
    if(version!==listRequest)return;
    get('new-case').hidden=team;
    get('case-library').hidden=false;
    const list=get('case-list');
    list.replaceChildren();
    if(!cases.length)list.append(element('p','ยังไม่มีเรื่องในสถานะนี้'));
    for(const item of cases){
      const row=element('p','');
      row.append(button(item.title,()=>openCase(item.id)), ' '+stateNames[item.status]);
      list.append(row);
    }
    const pages=get('case-pages');
    pages.replaceChildren(element('span','หน้า '+pagination.page+' / '+pagination.pages));
    if(pagination.page>1)pages.append(button('ก่อนหน้า',()=>load(pagination.page-1)));
    if(pagination.page<pagination.pages)pages.append(button('ถัดไป',()=>load(pagination.page+1)));
  }catch(error){if(version===listRequest)statusText(error);}
}

function renderCase(item,focus){
  selected=item.id;
  get('case-detail').hidden=false;
  const heading=get('case-title');
  heading.textContent=item.title;
  get('case-status').textContent=stateNames[item.status];
  const thread=get('case-messages');
  thread.replaceChildren();
  for(const entry of item.messages){
    const heading=element('strong',(entry.author==='team'?'ทีม GoAround':team?'ผู้ส่งเรื่อง':'คุณ')+
      ' · '+new Date(entry.createdAt).toLocaleString('th-TH'));
    const message=element('p',entry.message);
    message.className='case-message';
    thread.append(heading,message);
  }
  replyForm.hidden=!team&&item.status==='closed';
  replyForm.elements.status.value=item.status==='closed'?'closed':'waiting';
  if(focus)heading.focus();
}

async function openCase(id){
  const version=++detailRequest;
  try{
    const data=await request('/'+id);
    if(version===detailRequest)renderCase(data.case,true);
  }catch(error){if(version===detailRequest)statusText(error);}
}

newForm.addEventListener('submit',async event=>{
  event.preventDefault();
  const submit=event.submitter;
  submit.disabled=true;
  try{
    const result=await request('',Object.fromEntries(new FormData(newForm)));
    newForm.reset();
    renderCase(result.case,true);
    notice.textContent='ส่งเรื่องแล้ว';
    await load();
  }catch(error){statusText(error);}
  finally{submit.disabled=false;}
});

replyForm.addEventListener('submit',async event=>{
  event.preventDefault();
  const id=selected;
  const submit=event.submitter;
  submit.disabled=true;
  try{
    const result=await request('/'+id,Object.fromEntries(new FormData(replyForm)));
    if(selected===id){
      replyForm.reset();
      renderCase(result.case,false);
    }
    notice.textContent='บันทึกการตอบกลับแล้ว';
    await load();
  }catch(error){statusText(error);}
  finally{submit.disabled=false;}
});

get('case-filter').addEventListener('change',()=>load());
load();
