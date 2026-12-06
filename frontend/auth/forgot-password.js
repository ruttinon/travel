'use strict';

const form = document.getElementById('forgotForm');
const feedback = document.getElementById('resetFeedback');
const submit = document.getElementById('btnReset');
const params = new URLSearchParams(location.search);
const verifyToken = params.get('verify');
const resetToken = params.get('reset');
const mode = params.has('verify') ? 'verify' : params.has('reset') ? 'reset' : 'request';

const content = {
  request:['ลืมรหัสผ่าน','กรอกอีเมลที่ใช้สมัครเพื่อขอลิงก์ตั้งรหัสผ่านใหม่','ขอลิงก์ตั้งรหัสผ่าน'],
  reset:['ตั้งรหัสผ่านใหม่','ตั้งรหัสผ่านที่มีอย่างน้อย 8 ตัวอักษร','บันทึกรหัสผ่านใหม่'],
  verify:['ยืนยันอีเมล','กดยืนยันเพื่อเชื่อมอีเมลนี้กับบัญชี GoAround','ยืนยันอีเมล']
};

document.getElementById('recoveryTitle').textContent = content[mode][0];
document.getElementById('recoveryDescription').textContent = content[mode][1];
submit.textContent = content[mode][2];
if (mode !== 'request') {
  document.getElementById('recoveryEmailField').hidden = true;
  document.getElementById('resetEmail').disabled = true;
}
if (mode === 'reset') {
  document.getElementById('recoveryPasswordFields').hidden = false;
  form.elements.password.disabled = false;
  form.elements.confirmPassword.disabled = false;
}

function message(text, error = false) {
  feedback.textContent = text;
  feedback.classList.toggle('error',error);
  feedback.hidden = false;
}

form.addEventListener('submit',async event => {
  event.preventDefault();
  const password = form.elements.password.value;
  if (mode === 'reset' && password !== form.elements.confirmPassword.value) {
    message('รหัสผ่านที่กรอกทั้งสองช่องไม่ตรงกัน',true);
    return;
  }
  const config = {
    request:['/api/auth/password/forgot',{email:form.elements.email.value.trim()}],
    reset:['/api/auth/password/reset',{token:resetToken,password}],
    verify:['/api/auth/verify',{token:verifyToken}]
  };
  const [route, body] = config[mode];
  submit.disabled = true;
  feedback.hidden = true;
  try {
    const response = await fetch(route,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status===503) throw new Error('ระบบส่งอีเมลยังไม่พร้อม กรุณาลองใหม่ภายหลัง');
      throw new Error(result.error || 'ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง');
    }
    if (mode==='request') {
      const instruction = result.delivery==='dev-console' ?
        'หากมีบัญชีอีเมลนี้ ลิงก์จะอยู่ในหน้าต่างเซิร์ฟเวอร์ของชุดทดลอง' :
        'หากมีบัญชีอีเมลนี้ กรุณาตรวจกล่องจดหมายและอีเมลขยะ';
      message(instruction);
    } else {
      history.replaceState(null,'',location.pathname);
      message(mode==='verify'?'ยืนยันอีเมลแล้ว กลับไปเข้าสู่ระบบได้เลย':'บันทึกรหัสผ่านใหม่แล้ว เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
      form.hidden = true;
    }
  } catch(error) {
    message(error.message,true);
  } finally {
    submit.disabled = false;
  }
});
