/* Shared account provider controls for the login and registration pages. */
(() => {
  'use strict';
  const googleButton = document.getElementById('btn-google');
  const facebookButton = document.getElementById('btn-facebook');
  if (!googleButton && !facebookButton) return;

  const params = new URLSearchParams(location.search);
  const next = params.get('next') || '';
  const source = document.getElementById('registerForm') ? 'register' : 'login';
  const facebookResult = params.get('facebook');
  const providerStatus = document.querySelector('[data-provider-status]');
  let config;

  window.travalNext = () => next.length<=512 && /^\/(?![\/\\])[\w\-./#?=&%]*$/.test(next) ? next : '/profile.html';

  if (next && window.travalNext()===next) {
    document.querySelectorAll('[data-auth-route]').forEach(link => {
      link.href += '?'+new URLSearchParams({next});
    });
  }

  function notice(message) {
    providerStatus.textContent = message;
    providerStatus.hidden = false;
  }

  const facebookMessages = {
    cancelled:'ยกเลิกการเข้าสู่ระบบด้วย Facebook แล้ว',
    expired:'การเข้าสู่ระบบด้วย Facebook หมดเวลา กรุณาลองใหม่',
    email:'กรุณาอนุญาตให้ Facebook แชร์อีเมล หรือสมัครด้วยอีเมลโดยตรง',
    existing:'อีเมลนี้มีบัญชี GoAround แล้ว กรุณาใช้วิธีที่เคยเข้าสู่ระบบ',
    unavailable:'บัญชีนี้เข้าใช้งานไม่ได้ กรุณาติดต่อทีม GoAround',
    failed:'เข้าสู่ระบบด้วย Facebook ไม่สำเร็จ กรุณาลองใหม่'
  };
  if (Object.hasOwn(facebookMessages,facebookResult)) notice(facebookMessages[facebookResult]);

  facebookButton?.addEventListener('click',() => {
    const localOrigin = config?.localSignIn?.facebookEnabled ? config.localSignIn.origin : '';
    if (!config?.facebookEnabled && !localOrigin) {
      notice('Facebook ยังไม่ได้เปิดใช้งานในชุดนี้ คุณเข้าสู่ระบบด้วยอีเมลได้');
      return;
    }
    const flow = new URLSearchParams({source,next:window.travalNext()});
    if (facebookResult==='email') flow.set('retry','email');
    location.assign(localOrigin+'/api/auth/facebook/start?'+flow);
  });

  googleButton?.addEventListener('click',() => {
    if (config?.googleClientId && config.localSignIn) {
      location.assign(config.localSignIn.origin+'/'+source+'.html'+location.search);
      return;
    }
    const message = config?.googleClientId ?
      'เชื่อมต่อ Google ไม่สำเร็จ กรุณารีเฟรชแล้วลองใหม่' :
      'Google ยังไม่ได้เปิดใช้งานในชุดนี้ คุณเข้าสู่ระบบด้วยอีเมลได้';
    notice(message);
  });

  function loadGoogle() {
    return new Promise((resolve,reject) => {
      if (window.google?.accounts?.id) return resolve();
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  async function onGoogleCredential({credential}) {
    try {
      const response = await fetch('/api/auth/social',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({provider:'google',credential})
      });
      if (response.status===409) throw new Error(facebookMessages.existing);
      if (!response.ok) throw new Error('เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองใหม่');
      location.assign(window.travalNext());
    } catch (error) {
      notice(error.message);
    }
  }

  async function start() {
    let slot;
    try {
      const response = await fetch('/api/auth/config',{cache:'no-store'});
      if (!response.ok) return;
      config = await response.json();
      document.querySelectorAll('[data-demo-login]').forEach(element => {
        element.hidden = !config.demoLogins;
        element.style.display = config.demoLogins ? 'flex' : 'none';
      });
      if (!googleButton || !config.googleClientId || config.localSignIn) return;
      await loadGoogle();
      slot = document.createElement('div');
      slot.className = 'google-signin-slot';
      const width = Math.max(200,Math.min(400,Math.round(googleButton.offsetWidth)));
      googleButton.insertAdjacentElement('afterend',slot);
      window.google.accounts.id.initialize({
        client_id:config.googleClientId,callback:onGoogleCredential,ux_mode:'popup',
        context:source==='register'?'signup':'signin',cancel_on_tap_outside:true
      });
      window.google.accounts.id.renderButton(slot,{
        type:'standard',theme:'outline',size:'large',text:source==='register'?'signup_with':'signin_with',
        shape:'rectangular',logo_alignment:'left',width
      });
      googleButton.hidden = true;
    } catch {
      slot?.remove();
    }
  }
  start();
})();
