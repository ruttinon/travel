'use strict';
const root=document.getElementById('business-admin-root'),toastNode=document.getElementById('admin-business-toast');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={tab:'businesses',page:1,q:'',status:'all',busy:false};
const pager=window.GoAroundAdminPagination;
let toastTimer,request=0;
function toast(s){toastNode.textContent=s;toastNode.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toastNode.classList.remove('show'),3500)}
async function api(url,method='GET',body){const r=await fetch(url,{method,cache:'no-store',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});let d={};try{d=await r.json()}catch{}if(!r.ok){const e=new Error(d.error||`HTTP ${r.status}`);e.status=r.status;throw e}return d}
function chip(status){return `<span class="tag ${esc(status)}">${esc(status)}</span>`}
function image(src){return /^\/uploads\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(src||'')?src.replace('/uploads/','/api/admin/business-media/'):'assets/terraced-fields.webp'}
function businessTop(){return `<header class="moderation-top"><a class="brand" href="/">unfold<i>.</i></a><nav><a href="/admin.html">Places</a><a href="/moderation.html">Reviews</a><a class="active" href="/business-admin.html">Businesses</a><a href="/business.html">Owner portal ↗</a></nav></header>`}
function summary(title,value){return `<span class="detail"><strong>${title}:</strong> ${esc(value||'—')}</span>`}
function businessCard(b){return `<article class="review-card"><div><div class="status-row">${chip(b.status)}<strong>${esc(b.type)}</strong>${b.ownerVerified?`<strong style="color:#438b48">EMAIL VERIFIED</strong>`:`<strong style="color:#ac6b41">EMAIL NOT VERIFIED</strong>`}</div><h2 style="margin-top:15px">${esc(b.name)}</h2><div class="detail">${summary('Owner',b.ownerEmail)}<br>${summary('Contact',b.contactEmail)}<br>${summary('Phone',b.phone)}<br>${summary('Website',b.website)}<br>${summary('Places',String(b.placeCount))}</div>${b.description?`<div class="sub">${esc(b.description)}</div>`:''}${b.note?`<div class="review-warn">Admin note: ${esc(b.note)}</div>`:''}</div><div class="actions"><button class="btn primary small" data-type="business" data-id="${esc(b.id)}" data-status="approved" ${b.status==='approved'?'disabled':''}>${b.status==='suspended'?'Restore access':'Approve'}</button><button class="btn small" data-type="business" data-id="${esc(b.id)}" data-status="rejected" ${b.status==='rejected'?'disabled':''}>Reject</button>${b.status==='approved'?`<button class="btn danger small" data-type="business" data-id="${esc(b.id)}" data-status="suspended">Suspend</button>`:''}</div></article>`}
function payloadCard(s){const p=s.payload||{};const hasData=s.action!=='claim';return `<article class="review-card"><div><div class="status-row">${chip(s.status)}<strong>${esc(s.action.toUpperCase())} · ${esc(s.businessName)}</strong></div><h2 style="margin-top:14px">${esc(p.en||s.placeId||'New place')}</h2><p class="detail">${esc(p.locEn||'')} ${p.category?'· '+esc(p.category):''} ${s.placeId?'· '+esc(s.placeId):''}</p>${hasData?`<div class="before-after"><div class="review-compare"><b>Proposed listing</b><p>${esc(p.en)}</p><p>${esc(p.locEn)}</p><p>${esc(p.storyEn||'')}</p><p>Coordinates: ${esc(p.lat)}, ${esc(p.lon)}</p><p>Starting price: ${esc(p.priceFrom||'—')} ${esc(p.currency||'')}</p></div><div class="review-compare"><b>Images to check</b><img class="photo-side" src="${esc(image(p.photo))}" alt="Proposed place photo">${(p.gallery||[]).length?`<p>${p.gallery.length} additional photos</p>`:''}</div></div>`:`<div class="callout"><b>Evidence of ownership</b><p>${esc(s.evidence)}</p></div>`}${s.note?`<div class="review-warn">Review note: ${esc(s.note)}</div>`:''}${s.status==='pending'&&s.businessStatus!=='approved'?`<p class="admin-queue-warning">รอเปิดสิทธิ์บัญชีร้านก่อนอนุมัติ</p>`:''}<p class="detail">Submitted ${new Date(s.updatedAt).toLocaleString()}</p></div><div class="actions">${s.status==='pending'?`<button class="btn primary small" data-type="submission" data-id="${esc(s.id)}" data-status="approved" ${s.businessStatus!=='approved'?'disabled':''}>Approve</button><button class="btn small" data-type="submission" data-id="${esc(s.id)}" data-status="rejected">Reject</button>`:'<span class="muted small">Reviewed</span>'}</div></article>`}
function render(){
  const business=state.tab==='businesses';
  const choices=business?['all','pending','approved','rejected','suspended']:['all','pending','approved','rejected','draft'];
  root.innerHTML=`${businessTop()}<main class="review-main">
    <div class="review-head"><div><h1>Business reviews<span>.</span></h1><p>ตรวจบัญชีผู้ประกอบการและคำขอจัดการสถานที่</p></div><button class="btn" data-action="refresh">โหลดล่าสุด</button></div>
    <div class="moderation-tabs">
      <button class="${business?'active':''}" data-action="tab" data-tab="businesses">บัญชีผู้ประกอบการ</button>
      <button class="${business?'':'active'}" data-action="tab" data-tab="submissions">คำขอสถานที่</button>
    </div>
    <form id="businessQueueFilters" class="admin-queue-tools">
      <label>ค้นหา <input type="search" name="q" maxlength="160" value="${esc(state.q)}"></label>
      <label>สถานะ <select name="status">${choices.map(item=>`<option value="${item}" ${item===state.status?'selected':''}>${item==='all'?'ทั้งหมด':item}</option>`).join('')}</select></label>
      <button type="submit" class="btn">ค้นหา</button>
    </form>
    <div class="moderation-list" id="businessQueueRows" aria-live="polite"></div>
    <div class="admin-pagination" id="businessQueuePages"></div>
  </main>`;
}
async function reload(page=state.page){
  const attempt=++request;
  const panel=document.getElementById('businessQueueRows'),controls=document.getElementById('businessQueuePages');
  const business=state.tab==='businesses';
  const endpoint=business?'businesses':'business-submissions';
  const query=pager.query({page,status:state.status,q:state.q});
  panel.setAttribute('aria-busy','true');
  controls.textContent='กำลังโหลด…';
  try{
    const data=await api('/api/admin/'+endpoint+'?'+query);
    if(attempt!==request)return;
    const records=business?data.businesses:data.submissions;
    panel.innerHTML=records.length?records.map(business?businessCard:payloadCard).join(''):'<div class="empty">ไม่พบรายการ</div>';
    state.page=data.pagination.page;
    pager.mount(controls,data.pagination,reload);
  }catch(error){
    if(attempt!==request)return;
    panel.innerHTML=`<div class="empty">${esc(error.message)} <a href="/admin.html">เปิดหน้าแอดมิน</a></div>`;
    controls.replaceChildren();
  }finally{
    if(attempt===request)panel.setAttribute('aria-busy','false');
  }
}
document.addEventListener('submit',event=>{
  if(event.target.id!=='businessQueueFilters')return;
  event.preventDefault();
  const filters=new FormData(event.target);
  state.q=filters.get('q');
  state.status=filters.get('status');
  reload(1);
});
async function handle(e){
  const action=e.target.closest('[data-action]');
  if(action){
    if(action.dataset.action==='tab'){
      state.tab=action.dataset.tab;state.status='all';state.q='';state.page=1;
      render();await reload(1);
    }else if(action.dataset.action==='refresh')await reload();
    return;
  }
  const btn=e.target.closest('[data-type][data-status]');if(!btn||state.busy)return;
 const type=btn.dataset.type,id=btn.dataset.id,status=btn.dataset.status;const display=type==='business'?'business account':'place request';
 let note='';if(status==='rejected'||status==='suspended'){const entered=prompt(`Reason for ${status} (shown to the owner):`);if(entered===null)return;note=entered.trim();if(!note){toast('Please enter a reason');return}}
 else if(!confirm(`Approve this ${display}? ${type==='submission'?'For a new place or edit, this changes the PUBLIC listing.':''}`))return;
 state.busy=true;btn.disabled=true;try{const url=type==='business'?`/api/admin/businesses/${id}/decision`:`/api/admin/business-submissions/${id}/decision`;await api(url,'POST',{status,note});await reload();toast(`Review complete: ${status}`)}catch(err){toast(err.message)}finally{state.busy=false;btn.disabled=false}}
document.addEventListener('click',e=>{Promise.resolve(handle(e)).catch(err=>toast(err.message))});render();reload();
