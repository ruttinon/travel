'use strict';
(function () {
  const root = document.getElementById('place-manager');
  const editor = document.getElementById('place-editor');
  const list = document.getElementById('place-list');
  const notice = document.getElementById('place-notice');
  const provinceFilter = document.getElementById('place-filter-province');
  const statusFilter = document.getElementById('place-filter-status');
  const freshnessFilter = document.getElementById('place-filter-freshness');
  const search = document.getElementById('place-search');
  const pager = document.getElementById('place-pager');
  const archiveButton = document.getElementById('place-bulk-archive');
  const restoreButton = document.getElementById('place-bulk-restore');
  const importFile = document.getElementById('place-import-file');
  const selection = new Set();
  let pageNumber=1, requestNumber=0, searchTimer;
  const statuses = {published:'เผยแพร่แล้ว', draft:'ฉบับร่าง', archived:'ซ่อนแล้ว'};
  const categories = {nature:'ธรรมชาติ', food:'อาหารและตลาด', stay:'ที่พัก', culture:'วัฒนธรรม', shop:'ร้านค้า', fuel:'ปั๊มน้ำมัน'};
  const regions = {north:'ภาคเหนือ', northeast:'ภาคอีสาน', central:'ภาคกลาง', east:'ภาคตะวันออก', west:'ภาคตะวันตก', south:'ภาคใต้', world:'ต่างประเทศ'};
  const dayNames = ['อาทิตย์','จันทร์','อังคาร','พุธ','พฤหัสบดี','ศุกร์','เสาร์'];
  const blank = {category:'nature', region:'north', status:'draft', photoRequired:true};
  let places = [], provinces = [], active = null, picker = null;
  let loading = false, busy = false, dirty = false, hoursDirty = false;

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  }
  function setNotice(text, isError = false) {
    notice.textContent = text;
    notice.classList.toggle('pm-error', isError);
  }
  async function api(route, method = 'GET', body) {
    const response = await fetch('/api/admin' + route, {
      method,
      cache:'no-store',
      ...(body === undefined ? {} : {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'เชื่อมต่อระบบไม่สำเร็จ');
    return result;
  }
  function provinceOptions(value) {
    const missing = value && !provinces.some(p => p.id === value);
    const options = provinces.map(p => `<option value="${esc(p.id)}" ${p.id === value ? 'selected' : ''}>${esc(p.th)}</option>`).join('');
    return (missing ? `<option value="${esc(value)}" selected>${esc(value)}</option>` : '') + options;
  }
  function renderList() {
    list.innerHTML = places.length ? places.map(p => `
      <article class="pm-row">
        <div><label><input type="checkbox" data-select-place="${esc(p.id)}" aria-label="เลือก ${esc(p.th || p.en)}"> <strong>${esc(p.th || p.en)}</strong></label><small>${esc(p.locTh || p.locEn)}</small></div>
        <div><span class="pm-status pm-${esc(p.status)}">${esc(statuses[p.status] || p.status)}</span>
        <small>${p.checkedOn ? 'ตรวจข้อมูล ' + esc(p.checkedOn) : 'รอตรวจข้อมูล'}</small></div>
        <button type="button" class="btn-action" data-edit-place="${esc(p.id)}" aria-label="แก้ ${esc(p.th || p.en)}">แก้ไข</button>
      </article>`).join('') : '<p class="pm-empty">ไม่พบสถานที่ตามตัวกรอง</p>';
  }
  function filters() {
    return new URLSearchParams({status:statusFilter.value||'all',province:provinceFilter.value,freshness:freshnessFilter.value,q:search.value.trim()});
  }
  function updateSelection() {
    archiveButton.disabled = loading || !places.some(p=>selection.has(p.id)&&p.status!=='archived');
    restoreButton.disabled = loading || !selection.size || places.some(p=>selection.has(p.id)&&p.status!=='archived');
  }
  async function load({silent=false,page=1}={}) {
    const request=++requestNumber;
    selection.clear();
    loading=true;
    updateSelection();
    const params=filters();
    document.getElementById('place-export').href='/api/admin/places/export?'+params;
    params.set('page',page);
    if(!silent)setNotice('กำลังโหลดรายการ…');
    try {
      const [{places:rows,pagination},catalog]=await Promise.all([
        api('/places?'+params), GoAroundProvinces.load().catch(()=>[])
      ]);
      if(request!==requestNumber)return;
      places=rows;
      pageNumber=pagination.page;
      provinces=GoAroundProvinces.sorted(catalog,'th');
      provinceFilter.innerHTML='<option value="">ทุกจังหวัด</option>'+provinceOptions(provinceFilter.value);
      renderList();
      GoAroundAdminPagination.mount(pager,pagination,next=>load({page:next}));
      if(!silent)setNotice('');
    }catch(error){
      if(request===requestNumber)setNotice(error.message,true);
    }finally{
      if(request===requestNumber){loading=false;updateSelection();}
    }
  }

  async function bulkUpdate(action) {
    if(busy || loading || !selection.size || !canDiscard())return;
    const ids=[...selection];
    const wording=action==='archive'?'ซ่อน':'กู้คืนเป็นฉบับร่าง';
    if(!confirm(wording+' '+ids.length+' รายการที่เลือกใช่ไหม?'))return;
    busy=true;
    try {
      const result=await api('/places/bulk','POST',{action,ids});
      closeEditor();
      await load({silent:true,page:pageNumber});
      setNotice(wording+' '+result.changed+' รายการแล้ว');
      window.loadDashboardStats?.();
    }catch(error){setNotice(error.message,true);}
    finally{busy=false;}
  }

  async function importDrafts(file) {
    if(!file||busy||loading)return;
    busy=true;
    try{
      if(file.size>1024*1024)throw new Error('ไฟล์ JSON ต้องมีขนาดไม่เกิน 1 MB');
      const result=await api('/places/import','POST',JSON.parse(await file.text()));
      await load({silent:true});
      setNotice('เพิ่มฉบับร่าง '+result.imported+' รายการแล้ว');
      window.loadDashboardStats?.();
    }catch(error){setNotice(error.message,true);}
    finally{busy=false;}
  }

  document.getElementById('place-import').addEventListener('click',()=>{if(!busy&&canDiscard())importFile.click();});
  importFile.addEventListener('change',()=>{
    const file=importFile.files[0];
    importFile.value='';
    if(file){closeEditor();importDrafts(file);}
  });
  document.getElementById('place-import-template').addEventListener('click',()=>{
    const places=[{id:'example-draft',en:'Example place',th:'สถานที่ตัวอย่าง',locEn:'Chiang Mai',locTh:'เชียงใหม่',category:'culture',region:'north',province:'TH-50'}];
    const link=document.createElement('a');
    const url=URL.createObjectURL(new Blob([JSON.stringify({places},null,2)],{type:'application/json'}));
    link.href=url;
    link.download='goaround-place-import.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  archiveButton.addEventListener('click',()=>bulkUpdate('archive'));
  restoreButton.addEventListener('click',()=>bulkUpdate('restore'));
  function dropdown(name, label, options, selected) {
    return `<label>${label}<select name="${name}">${Object.entries(options).map(([key,text]) =>
      `<option value="${key}" ${key === selected ? 'selected' : ''}>${text}</option>`
    ).join('')}</select></label>`;
  }
  function input(name, label, value, attrs = '') {
    return `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  }
  function area(name, label, value) {
    return `<label>${label}<textarea name="${name}" maxlength="2000" rows="3">${esc(value)}</textarea></label>`;
  }
  function interval(pair = ['','']) {
    return `<div class="pm-interval">
      <label>เปิด<input data-opens inputmode="numeric" placeholder="08:30" maxlength="5" value="${esc(pair[0])}"></label>
      <label>ปิด<input data-closes inputmode="numeric" placeholder="17:00" maxlength="5" value="${esc(pair[1])}"></label>
      <button type="button" class="btn-action" data-remove-interval>ลบช่วง</button>
    </div>`;
  }
  function hoursRows(weekly) {
    return [1,2,3,4,5,6,0].map(day => {
      const spans = weekly[day];
      const state = !Array.isArray(spans) ? 'unknown' : spans.length ? 'open' : 'closed';
      return `<div class="pm-hours-row" data-day="${day}">
        <label>${dayNames[day]}<select data-hours-status aria-label="เวลาเปิดวัน${dayNames[day]}">
          <option value="unknown" ${state === 'unknown' ? 'selected' : ''}>ยังไม่มีข้อมูล</option>
          <option value="open" ${state === 'open' ? 'selected' : ''}>เปิดตามช่วงเวลา</option>
          <option value="closed" ${state === 'closed' ? 'selected' : ''}>ปิดทั้งวัน</option>
        </select></label>
        <div data-day-times ${state !== 'open' ? 'hidden' : ''}>
          <div data-intervals>${(spans?.length ? spans : [undefined]).map(interval).join('')}</div>
          <button type="button" class="btn-action" data-add-interval>เพิ่มช่วงเวลา</button>
        </div>
      </div>`;
    }).join('');
  }
  function collectHours(form) {
    const weekly = {};
    for (const row of form.querySelectorAll('[data-day]')) {
      const status = row.querySelector('[data-hours-status]').value;
      if (status === 'unknown') continue;
      const day = row.dataset.day;
      weekly[day] = status === 'closed' ? [] : Array.from(row.querySelectorAll('.pm-interval'), span => [
        span.querySelector('[data-opens]').value.trim(),span.querySelector('[data-closes]').value.trim()
      ]);
      for (const [start,end] of weekly[day]) {
        const from = GoAroundSchedule.minutes(start), to = GoAroundSchedule.minutes(end);
        if (from === null || to === null || from >= to) throw new Error('ตรวจเวลาเปิดและปิดของวัน' + dayNames[day]);
      }
    }
    return weekly;
  }
  function coverUrl(path) {
    if (/^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path || '')) return '/api/admin/place-media/' + path.split('/').pop();
    if (/^\/?assets\/[a-z0-9_.-]+\.(jpg|png|webp)$/.test(path || '')) return '/' + path.replace(/^\//,'');
    return '';
  }
  function closeEditor() {
    picker?.destroy?.();
    picker = null;
    active = null;
    dirty = false;
    editor.hidden = true;
    editor.replaceChildren();
  }
  function canDiscard() {
    return !dirty || confirm('ต้องการออกโดยไม่บันทึกการเปลี่ยนแปลงหรือไม่?');
  }
  function openEditor(place, focus = true) {
    closeEditor();
    active = place || {...blank};
    hoursDirty = false;
    const p = active, weekly = p.storedHours || {};
    const legacy = Object.entries(weekly).filter(([d]) => !/^[0-6]$/.test(d));
    const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const cover = coverUrl(p.photo);
    editor.hidden = false;
    editor.innerHTML = `
      <div class="pm-editor-head"><h2>${p.id ? 'แก้ไขสถานที่' : 'เพิ่มสถานที่'}</h2>
        <button type="button" class="btn-action" data-close-editor>ปิด</button>
      </div>
      <form id="place-form">
        <section aria-label="ข้อมูลสถานที่" class="pm-field-grid">
          ${input('th','ชื่อภาษาไทย',p.th,'maxlength="120"')}
          ${input('en','ชื่อภาษาอังกฤษ',p.en,'required maxlength="120"')}
          ${input('locTh','พื้นที่หรือที่อยู่ภาษาไทย',p.locTh,'maxlength="160"')}
          ${input('locEn','พื้นที่หรือที่อยู่ภาษาอังกฤษ',p.locEn,'required maxlength="160"')}
          <label>จังหวัด<select name="province"><option value="">เลือกจังหวัด</option>${provinceOptions(p.province)}</select></label>
          ${dropdown('region','ภูมิภาค',regions,p.region)}
          ${dropdown('category','หมวดสถานที่',categories,p.category)}
          ${input('visit','ระยะเวลาแวะ',p.visit,'maxlength="40" placeholder="เช่น 45 นาที"')}
          ${input('lat','ละติจูด',p.lat,'type="number" step="any" min="-85" max="85"')}
          ${input('lon','ลองจิจูด',p.lon,'type="number" step="any" min="-180" max="180"')}
        </section>
        <div class="pm-actions">
          <button type="button" class="btn-action" data-pick-on-map>เลือกพิกัดบนแผนที่</button>
          <button type="button" class="btn-action" data-duplicate>ตรวจสถานที่ซ้ำ</button>
        </div>
        <div class="pm-map" data-place-map hidden></div>
        <div data-duplicate-results class="pm-results" aria-live="polite"></div>
        <section class="pm-field-grid" aria-label="ข้อมูลที่แสดงในแอป">
          ${area('storyTh','รายละเอียดภาษาไทย',p.storyTh)}
          ${area('storyEn','รายละเอียดภาษาอังกฤษ',p.storyEn)}
          ${input('checkedOn','วันที่ตรวจข้อมูล',p.checkedOn,'type="date" max="'+today+'"')}
          ${input('sourceUrl','ลิงก์แหล่งข้อมูล',p.sourceUrl,'type="url" maxlength="500"')}
          <label>รูปหน้าปก<input name="coverFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
          ${cover ? `<img class="pm-cover" src="${esc(cover)}" alt="รูปหน้าปกปัจจุบัน">` : ''}
        </section>
        <details class="pm-hours" ${p.id ? '' : 'open'}>
          <summary>เวลาเปิด–ปิดรายวัน</summary>
          ${p.hoursFromShop ? '<p class="pm-help">วันที่ร้านระบุในหน้าร้านที่เผยแพร่จะใช้เวลาของร้านก่อน</p>' : ''}
          ${legacy.length ? `<p class="pm-help">ข้อมูลเดิม ${legacy.map(([key,value])=>esc(key + ' ' + value)).join(' · ')} ปรับเป็นช่วงเวลาด้วยช่องด้านล่างได้</p>` : ''}
          ${hoursRows(weekly)}
        </details>
        <div class="pm-actions pm-save">
          ${p.status === 'archived' ? '<button type="button" class="btn-action primary" data-status-action="restore">กู้คืนเป็นฉบับร่าง</button>' : `
            ${p.status !== 'published' ? '<button type="submit" class="btn-action" value="draft">บันทึกร่าง</button>' : ''}
            <button type="submit" class="btn-action primary" value="published">${p.status === 'published' ? 'บันทึกการแก้ไข' : 'เผยแพร่สถานที่'}</button>
            ${p.id ? '<button type="button" class="btn-action" data-status-action="archive">ซ่อนสถานที่</button>' : ''}
          `}
        </div>
        <p class="pm-notice" data-editor-message aria-live="polite"></p>
      </form>`;
    if (focus) editor.querySelector('input[name=th]').focus({preventScroll:true});
    editor.scrollIntoView({block:'nearest'});
  }
  function editorMessage(text,error=false){
    const message = editor.querySelector('[data-editor-message]');
    if (message) {
      message.textContent = text;
      message.classList.toggle('pm-error',error);
    }
  }
  function formData(form,status) {
    const payload = {...active};
    for (const [key,value] of new FormData(form)) if (typeof value === 'string') payload[key] = value;
    delete payload.photo;
    delete payload.gallery;
    delete payload.openingHours;
    payload.status = status;
    if (active.id) payload.baseUpdatedAt = active.updatedAt;
    if (hoursDirty) payload.weeklyHours = collectHours(form);
    return payload;
  }
  async function uploadedCover(file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024) {
      throw new Error('เลือกรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 5 MB');
    }
    const dataUrl = await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
      reader.onload=()=>resolve(reader.result);
      reader.readAsDataURL(file);
    });
    const result=await api('/uploads','POST',{dataUrl});
    return result.url;
  }
  async function afterChange(place,message) {
    await load({silent:true,page:pageNumber});
    openEditor(place,false);
    editorMessage(message);
    setNotice(message);
    window.loadDashboardStats?.();
  }
  async function save(event) {
    if (event.target.id !== 'place-form') return;
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const form=event.target;
    const status=event.submitter?.value||'draft';
    const submit=event.submitter;
    busy=true;
    if (submit) submit.disabled=true;
    try {
      const payload=formData(form,status);
      const file=form.elements.coverFile.files[0];
      if (status==='published'&&(!payload.lat||!payload.lon))throw new Error('กรอกพิกัดก่อนเผยแพร่');
      if (status==='published'&&!file&&!active.photo&&active.photoRequired)throw new Error('เพิ่มรูปหน้าปกก่อนเผยแพร่');
      if (file)payload.photo=await uploadedCover(file);
      const {place}=await api(active.id?'/places/'+encodeURIComponent(active.id):'/places',active.id?'PUT':'POST',payload);
      await afterChange(place,status==='published'?'บันทึกสถานที่แล้ว':'บันทึกร่างแล้ว');
    } catch(error){editorMessage(error.message,true);}
    finally{busy=false;if(submit)submit.disabled=false;}
  }
  async function checkDuplicate(form) {
    const {duplicates}=await api('/places/check-duplicates','POST',{
      en:form.elements.en.value,th:form.elements.th.value,
      lat:form.elements.lat.value,lon:form.elements.lon.value,excludeSlug:active.id
    });
    const box=form.querySelector('[data-duplicate-results]');
    box.innerHTML=duplicates.length ? '<p>พบรายการที่อาจซ้ำ</p><ul>' + duplicates.map(p=>
      `<li><button type="button" class="btn-action" data-edit-place="${esc(p.id)}">${esc(p.th || p.en)}</button> ${esc(p.reasons.join(' · '))}</li>`
    ).join('') + '</ul>' : '<p>ไม่พบรายการที่อาจซ้ำ</p>';
  }
  function showMap(form) {
    const box=form.querySelector('[data-place-map]');
    if (!box.hidden) return;
    box.hidden=false;
    const province=provinces.find(p=>p.id===form.elements.province.value);
    const lat=form.elements.lat.value,lon=form.elements.lon.value;
    picker=TravalMapPicker.attach(box,{
      lat:lat?Number(lat):province?(province.north+province.south)/2:13.7563,
      lon:lon?Number(lon):province?(province.west+province.east)/2:100.5018,
      zoom:lat&&lon?14:province?9:7,
      onChange(a,b){form.elements.lat.value=a;form.elements.lon.value=b;dirty=true;}
    });
  }

  root.addEventListener('submit',save);
  root.addEventListener('input',event=>{
    if(event.target===search){
      clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>load(),200);
    }
    if(event.target.closest('#place-form'))dirty=true;
    if(event.target.closest('[data-day]'))hoursDirty=true;
  });
  root.addEventListener('change',event=>{
    const target=event.target;
    if(target===provinceFilter||target===statusFilter||target===freshnessFilter)load();
    if(target.matches('[data-select-place]')){
      if(target.checked)selection.add(target.dataset.selectPlace);
      else selection.delete(target.dataset.selectPlace);
      updateSelection();
    }
    if(target.name==='province'){
      const province=provinces.find(p=>p.id===target.value);
      const form=target.form;
      if(province&&regions[province.region])form.elements.region.value=province.region;
      if(province&&!form.elements.locTh.value)form.elements.locTh.value=province.th;
      if(province&&!form.elements.locEn.value)form.elements.locEn.value=province.en;
    }
    if(target.matches('[data-hours-status]')) {
      target.closest('[data-day]').querySelector('[data-day-times]').hidden=target.value!=='open';
    }
    if(target.closest('#place-form'))dirty=true;
    if(target.closest('[data-day]'))hoursDirty=true;
  });
  document.getElementById('place-add').addEventListener('click',()=>{if(!busy&&canDiscard())openEditor(null);});
  document.getElementById('place-reload').addEventListener('click',()=>{
    if(!busy&&canDiscard()){closeEditor();load();}
  });
  root.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button||busy)return;
    const data=button.dataset;
    if(data.editPlace){
      if(!canDiscard())return;
      try{
        const place=places.find(item=>item.id===data.editPlace)|| (await api('/places/'+encodeURIComponent(data.editPlace))).place;
        openEditor(place);
      }catch(error){setNotice(error.message,true);}
    } else if('closeEditor' in data){
      if(canDiscard())closeEditor();
    } else if('addInterval' in data || 'removeInterval' in data){
      const intervals=button.closest('[data-day]').querySelector('[data-intervals]');
      if('addInterval' in data&&intervals.children.length<4)intervals.insertAdjacentHTML('beforeend',interval());
      if('removeInterval' in data&&intervals.children.length>1)button.closest('.pm-interval').remove();
      dirty=hoursDirty=true;
    } else if('pickOnMap' in data){
      showMap(button.form);
    } else if('duplicate' in data||data.statusAction){
      if(data.statusAction&&!canDiscard())return;
      busy=true;
      try{
        if('duplicate' in data)await checkDuplicate(button.form);
        else{
          const {place}=await api('/places/'+encodeURIComponent(active.id)+'/'+data.statusAction,'POST');
          await afterChange(place,data.statusAction==='archive'?'ซ่อนสถานที่แล้ว':'กู้คืนเป็นฉบับร่างแล้ว');
        }
      }catch(error){editorMessage(error.message,true);}
      finally{busy=false;}
    }
  });

  window.GoAroundAdminPlaces={load};
})();
