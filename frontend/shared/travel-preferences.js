'use strict';
const travelStyleKey = 'goaround-travel-styles';
const travelStyleOptions = ['nature','cafe','food','market','culture','hidden'];
window.GoAroundPreferences = {
  key(name) { return 'goaround-device-' + name; },
  enabled(name) {
    try { return localStorage.getItem(this.key(name)) !== 'off'; } catch { return true; }
  },
  set(name, enabled) {
    try { localStorage.setItem(this.key(name), enabled ? 'on' : 'off'); } catch {}
  },
  travelStyles() {
    try {
      const styles = JSON.parse(localStorage.getItem(travelStyleKey) || '[]');
      if (Array.isArray(styles)) return travelStyleOptions.filter(style => styles.includes(style));
    } catch {}
    return [];
  },
  setTravelStyles(styles) {
    try { localStorage.setItem(travelStyleKey,JSON.stringify(travelStyleOptions.filter(style => styles.includes(style)))); } catch {}
  }
};

window.GoAroundLang = {
  loggedIn: null,
  current: null,
  get() {
    try {
      const direct = localStorage.getItem('goaround-lang');
      if (direct === 'th' || direct === 'en') return direct;
      const stored = JSON.parse(localStorage.getItem('unfold-v2-user') || '{}');
      if (stored && (stored.lang === 'th' || stored.lang === 'en')) return stored.lang;
    } catch {}
    return this.current || 'th';
  },
  set(lang) {
    const next = lang === 'en' ? 'en' : 'th';
    this.current = next;
    try {
      localStorage.setItem('goaround-lang', next);
      const stored = JSON.parse(localStorage.getItem('unfold-v2-user') || '{}');
      stored.lang = next;
      localStorage.setItem('unfold-v2-user', JSON.stringify(stored));
    } catch {}
    this.apply();
    return next;
  },
  toggle() {
    return this.set(this.get() === 'th' ? 'en' : 'th');
  },
  apply() {
    const lang = this.get();
    document.documentElement.lang = lang;
    const isSignedIn = !!this.loggedIn;
    const navLabels = {
      '/#discover': { th: 'สำรวจ', en: 'Explore' },
      '/#map': { th: 'แผนที่', en: 'Map' },
      '/#saved': { th: 'บันทึก', en: 'Saved' },
      '/trips': { th: 'ทริปของฉัน', en: 'My trips', shortTh: 'ทริป', shortEn: 'Trips' },
      '/planner.html': { th: 'วางแผนทริป', en: 'Trip planner', shortTh: 'วางแผน', shortEn: 'Plan' }
    };
    document.querySelectorAll('.mast-links a[href], .nav-links a[href], .navigation a[href], .mobile-bottom-nav a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (href === '/profile.html' || href === '/login.html' || a.hasAttribute('data-auth-nav')) {
        a.setAttribute('data-auth-nav', '1');
        if (this.loggedIn === null) return;
        a.setAttribute('href', isSignedIn ? '/profile.html' : '/login.html');
        const label = isSignedIn
          ? (lang === 'th' ? 'โปรไฟล์' : 'Profile')
          : (lang === 'th' ? 'เข้าสู่ระบบ' : 'Sign in');
        if (a.closest('.mobile-bottom-nav')) {
          const span = a.querySelector('span');
          if (span) span.textContent = label;
        } else if (a.closest('.mast-links, .nav-links, .navigation')) {
          a.textContent = label;
        }
        return;
      }
      const map = navLabels[href];
      if (!map) return;
      if (a.closest('.mobile-bottom-nav')) {
        const span = a.querySelector('span');
        if (span) span.textContent = lang === 'th' ? (map.shortTh || map.th) : (map.shortEn || map.en);
      } else if (a.closest('.mast-links, .nav-links, .navigation')) {
        a.textContent = lang === 'th' ? map.th : map.en;
      }
    });
    document.querySelectorAll('[data-i18n-th]').forEach(el => {
      const txt = el.getAttribute(lang === 'th' ? 'data-i18n-th' : 'data-i18n-en');
      if (txt !== null) el.textContent = txt;
    });
    document.querySelectorAll('[data-i18n-ph-th]').forEach(el => {
      const ph = el.getAttribute(lang === 'th' ? 'data-i18n-ph-th' : 'data-i18n-ph-en');
      if (ph !== null) el.setAttribute('placeholder', ph);
    });
    document.querySelectorAll('[data-lang-toggle]').forEach(btn => {
      const span = btn.querySelector('.lang-text') || btn.querySelector('span') || btn;
      span.textContent = lang === 'th' ? 'EN' : 'ไทย';
      btn.setAttribute('title', lang === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย');
      btn.setAttribute('aria-label', lang === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย');
    });
    if (sharedTheme) updateThemeLabels(lang);
  },
  setSession(user) {
    this.loggedIn = Boolean(user);
    this.apply();
  },
  syncAuth() {
    fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(d => this.setSession(d?.user))
      .catch(() => {});
  },
  init() {
    const toggles = document.querySelectorAll('[data-lang-toggle]');
    if (!toggles.length) return;
    toggles.forEach(btn => btn.addEventListener('click', () => this.toggle()));
    this.apply();
    if (!document.documentElement.hasAttribute('data-auth-session-managed')) this.syncAuth();
  }
};

const sharedTheme = document.documentElement.hasAttribute('data-goaround-theme');
let currentTheme = 'light';
function updateThemeLabels(lang) {
  document.querySelectorAll('[data-set-theme]').forEach(button => {
    const light = button.dataset.setTheme === 'light';
    button.setAttribute('aria-label',lang === 'en' ? (light ? 'Light mode' : 'Dark mode') :
      (light ? 'โหมดสว่าง' : 'โหมดมืด'));
  });
}
function applySharedTheme(theme) {
  currentTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = currentTheme;
  document.querySelectorAll('[data-set-theme]').forEach(button => {
    const selected = button.dataset.setTheme === currentTheme;
    button.classList.toggle('active',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content',currentTheme === 'dark' ? '#0D1117' : '#143B2A');
}

if (sharedTheme) {
  try { currentTheme = localStorage.getItem('traval-theme'); } catch {}
  applySharedTheme(currentTheme);
}

function initSharedPreferences() {
  window.GoAroundLang.init();
  if (sharedTheme) {
    applySharedTheme(currentTheme);
    document.querySelectorAll('[data-set-theme]').forEach(button => {
      button.addEventListener('click',()=>{
        applySharedTheme(button.dataset.setTheme);
        try { localStorage.setItem('traval-theme',currentTheme); } catch {}
      });
    });
  }
  if (!window.GoAroundPreferences.enabled('safety')) {
    document.querySelectorAll('a.safety-icon-btn').forEach(link => { link.style.display = 'none'; });
  }
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded',initSharedPreferences,{once:true});
} else initSharedPreferences();
