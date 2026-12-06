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
