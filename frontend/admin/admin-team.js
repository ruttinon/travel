'use strict';
(function () {
  const view=document.getElementById('view-team');
  const list=document.getElementById('team-list');
  const notice=document.getElementById('team-notice');
  const roles={editor:'เจ้าหน้าที่ข้อมูลสถานที่',business:'เจ้าหน้าที่ตรวจร้านค้า',moderator:'เจ้าหน้าที่ตรวจเนื้อหา'};
  let busy=false;
  function esc(value){
    return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  async function api(route,method='GET',body){
    const response=await fetch('/api/admin/staff'+route,{
      method,cache:'no-store',
      ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'เชื่อมต่อระบบไม่สำเร็จ');
    return data;
  }
  function options(current){
    return Object.entries(roles).map(([role,label])=>
      '<option value="'+role+'"'+(current===role?' selected':'')+'>'+esc(label)+'</option>').join('');
  }
  function memberForm(member){
    const enabled=member.status==='active';
    return '<form class="adm-card pm-editor" data-member="'+esc(member.id)+'">'+
      '<h2>'+esc(member.name)+'</h2><p class="pm-help">'+esc(member.username)+'</p>'+
      '<div class="pm-field-grid"><label>หน้าที่<select name="role">'+options(member.role)+'</select></label>'+
      '<label>สถานะ<select name="status"><option value="active"'+(enabled?' selected':'')+'>เปิดใช้งาน</option>'+
      '<option value="suspended"'+(!enabled?' selected':'')+'>ระงับ</option></select></label>'+
      '<label>รหัสผ่านใหม่<input type="password" name="password" minlength="12" maxlength="128" autocomplete="new-password"></label></div>'+
      '<div class="pm-actions"><button type="submit" class="btn-action primary">บันทึกบัญชี</button></div></form>';
  }
  async function load(){
    try{
      const {staff}=await api('');
      list.innerHTML=staff.length?staff.map(memberForm).join(''):'<p>ยังไม่มีบัญชีทีม</p>';
      return true;
    }catch(error){notice.textContent=error.message;return false;}
  }
  view.addEventListener('submit',async event=>{
    const form=event.target;
    if(form.id!=='team-create'&&!form.dataset.member)return;
    event.preventDefault();
    if(busy)return;
    const body=Object.fromEntries(new FormData(form));
    const id=form.dataset.member;
    if(id&&!body.password)delete body.password;
    const button=event.submitter;
    busy=true;
    if(button)button.disabled=true;
    try{
      await api(id?'/'+encodeURIComponent(id):'',id?'PATCH':'POST',body);
      if(!id)form.reset();
      if(await load())notice.textContent=id?'อัปเดตบัญชีแล้ว':'เพิ่มบัญชีทีมแล้ว';
    }catch(error){notice.textContent=error.message;}
    finally{busy=false;if(button)button.disabled=false;}
  });
  window.GoAroundAdminTeam={load};
})();
