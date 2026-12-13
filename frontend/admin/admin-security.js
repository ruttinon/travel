'use strict';

const form=document.getElementById('mfa-form');
const status=document.getElementById('mfa-status');
const button=document.getElementById('mfa-action');
const codeRow=document.getElementById('mfa-code-row');
const keyBox=document.getElementById('mfa-key');
const secret=document.getElementById('mfa-secret');
const recovery=document.getElementById('mfa-recovery');
const recoveryCodes=document.getElementById('mfa-recovery-codes');
let step='begin';

async function request(body){
  const options={cache:'no-store'};
  if(body){
    options.method='POST';
    options.headers={'Content-Type':'application/json'};
    options.body=JSON.stringify(body);
  }
  const response=await fetch('/api/admin/security/mfa',options);
  if(response.status===401&&!body){
    location.replace('/admin.html');
    return null;
  }
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'จัดการการยืนยันไม่สำเร็จ');
  return data;
}

function update(enabled){
  step=enabled?'disable':'begin';
  form.reset();
  secret.value='';
  keyBox.hidden=true;
  codeRow.hidden=!enabled;
  form.elements.code.required=enabled;
  button.textContent=enabled?'ปิดการยืนยันสองขั้นตอน':'เริ่มตั้งค่า';
  status.textContent=enabled?'เปิดการยืนยันสองขั้นตอนแล้ว':'ยังไม่ได้เปิดการยืนยันสองขั้นตอน';
}

form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(step==='disable'&&!confirm('ต้องการปิดการยืนยันสองขั้นตอนของบัญชีนี้ใช่ไหม?'))return;
  button.disabled=true;
  try{
    const data=await request({action:step,password:form.elements.password.value,code:form.elements.code.value.trim()});
    if(step==='begin'){
      step='enable';
      keyBox.hidden=codeRow.hidden=false;
      form.elements.code.required=true;
      secret.value=data.secret;
      document.getElementById('mfa-secret-label').textContent='ชื่อบัญชี GoAround: '+data.username;
      button.textContent='ยืนยันและเปิดใช้';
      status.textContent='คีย์ใช้ตั้งค่าได้ 10 นาที';
      secret.focus();
      secret.select();
    }else{
      update(data.enabled);
      recovery.hidden=!data.recoveryCodes;
      recoveryCodes.textContent=data.recoveryCodes?.join('\n')||'';
    }
  }catch(error){
    status.textContent=error.message;
  }finally{
    button.disabled=false;
  }
});

request().then(data=>{
  if(!data)return;
  if(data.preview){
    status.textContent='บัญชีเดโมใช้การเข้าสู่ระบบแบบกดครั้งเดียว คุณตั้งการยืนยันสองขั้นตอนได้ด้วยบัญชีผู้ดูแลที่สร้างเอง';
    return;
  }
  form.hidden=false;
  update(data.enabled);
}).catch(error=>{status.textContent=error.message;});
