'use strict';

(() => {
  const cards = document.getElementById('preview-accounts');
  const panel = document.getElementById('preview-signin');
  if (!cards && !panel) return;

  const descriptions = {
    admin:'จัดการผู้ใช้ ทีม สถานที่ ร้านค้า และคิวตรวจเนื้อหา',
    owner:'ดูแลร้านและส่งข้อมูลให้ตรวจ',
    traveler:'ค้นหาสถานที่ จัดทริป และบันทึกทริป'
  };
  const labels = {admin:'แอดมิน',owner:'เจ้าของร้าน SME',traveler:'นักท่องเที่ยว'};

  async function post(url, body) {
    const response = await fetch(url, {
      method:'POST',
      ...(body ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
    });
    if (!response.ok) {
      const result = await response.json().catch(()=>({}));
      throw new Error(result.error || 'เข้าสู่ระบบไม่สำเร็จ');
    }
  }

  async function signIn(account, status, controls) {
    controls.forEach(control => { control.disabled = true; });
    status.textContent = 'กำลังเข้าสู่ระบบ…';
    try {
      await Promise.all([post('/api/admin/logout'),post('/api/auth/logout')]);
      if (account.kind==='admin') {
        await post('/api/admin/login',{username:account.username,password:account.password});
        location.assign('/admin.html');
      } else {
        await post('/api/auth/login',{email:account.username,password:account.password});
        const next = new URLSearchParams(location.search).get('next');
        const travelerPage = next && window.travalNext?.()===next ? next : '/#discover';
        location.assign(account.role==='owner'?'/business.html':travelerPage);
      }
    } catch(error) {
      status.textContent = error.message;
      controls.forEach(control => { control.disabled = false; });
    }
  }

  function accountCard(account, status) {
    const card = document.createElement('article');
    card.className = 'card';
    const title = document.createElement('h2');
    title.textContent = labels[account.role];
    const description = document.createElement('p');
    description.textContent = descriptions[account.role];
    const button = document.createElement('button');
    button.className = 'btn primary';
    button.type = 'button';
    button.textContent = 'เข้าใช้งาน';
    button.setAttribute('aria-label','เข้าใช้งาน '+labels[account.role]);
    button.addEventListener('click',() => signIn(account,status,[...cards.querySelectorAll('button')]));
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'ดูบัญชีและรหัสทดสอบ';
    const username = document.createElement('code');
    username.textContent = account.username;
    const password = document.createElement('code');
    password.textContent = account.password;
    details.append(summary,username,document.createElement('br'),password);
    card.append(title,description,button,details);
    return card;
  }

  function showDropdown(accounts) {
    const select = document.getElementById('preview-role');
    const submit = document.getElementById('preview-submit');
    const status = document.getElementById('preview-login-status');
    for (const account of accounts) {
      select.add(new Option(labels[account.role],account.role));
    }
    select.addEventListener('change',() => {
      submit.disabled = !select.value;
      status.textContent = '';
    });
    panel.addEventListener('submit',event => {
      event.preventDefault();
      const account = accounts.find(item => item.role === select.value);
      if (account) signIn(account,status,[select,submit]);
    });
    panel.hidden = false;
  }

  async function init() {
    const status = document.getElementById('preview-status');
    try {
      if (panel) {
        const config = await fetch('/api/auth/config',{cache:'no-store'});
        if (!config.ok || !(await config.json()).previewRoles) return;
      }
      const response = await fetch('/api/local-preview/accounts',{cache:'no-store'});
      if (!response.ok) throw new Error('ชุดบัญชีทดลองใช้ได้บนเครื่องที่เปิดโหมดทดลอง');
      const result = await response.json();
      const accounts = result.accounts.filter(account => Object.hasOwn(labels,account.role));
      if (cards) {
        cards.replaceChildren(...accounts.map(account => accountCard(account,status)));
        status.textContent = '';
      }
      if (panel && accounts.length) showDropdown(accounts);
    } catch(error) {
      if (status) status.textContent = error.message;
    }
  }
  init();
})();
