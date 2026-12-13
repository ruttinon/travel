'use strict';
window.GoAroundPreferences = {
  key(name) { return 'goaround-device-' + name; },
  enabled(name) {
    try { return localStorage.getItem(this.key(name)) !== 'off'; } catch { return true; }
  },
  set(name, enabled) {
    try { localStorage.setItem(this.key(name), enabled ? 'on' : 'off'); } catch {}
  }
};

/* ---- Moo: Shared Language Sync (TH / EN) & Auth-Aware Profile/Sign-In Nav ---- */
window.GoAroundLang = {
  loggedIn: false,
  get() {
    try {
      const direct = localStorage.getItem('goaround-lang');
      if (direct === 'th' || direct === 'en') return direct;
      const stored = JSON.parse(localStorage.getItem('unfold-v2-user') || '{}');
      if (stored && (stored.lang === 'th' || stored.lang === 'en')) return stored.lang;
    } catch {}
    return 'th';
  },
  set(lang) {
    const next = lang === 'en' ? 'en' : 'th';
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
    document.querySelectorAll('nav a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (href === '/profile.html' || href === '/login.html' || a.hasAttribute('data-auth-nav')) {
        a.setAttribute('data-auth-nav', '1');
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
    document.querySelectorAll('[data-lang-toggle], .lang-selector').forEach(btn => {
      const span = btn.querySelector('.lang-text') || btn.querySelector('span') || btn;
      span.textContent = lang === 'th' ? 'EN' : 'ไทย';
      btn.setAttribute('title', lang === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย');
      btn.setAttribute('aria-label', lang === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย');
    });
  },
  syncAuth() {
    fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        this.loggedIn = !!(d && d.user);
        this.apply();
      })
      .catch(() => {});
  },
  init() {
    document.querySelectorAll('[data-lang-toggle], .lang-selector').forEach(btn => {
      if (btn.dataset.langBound) return;
      btn.dataset.langBound = '1';
      btn.style.cursor = 'pointer';
      btn.addEventListener('click', () => this.toggle());
    });
    this.apply();
    this.syncAuth();
  }
};
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => window.GoAroundLang.init());
} else {
  window.GoAroundLang.init();
}
