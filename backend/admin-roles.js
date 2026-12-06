'use strict';

const roles = Object.freeze({
  admin: {label:'ผู้ดูแลหลัก', tab:'overview'},
  editor: {label:'เจ้าหน้าที่ข้อมูลสถานที่', tab:'places'},
  business: {label:'เจ้าหน้าที่ตรวจร้านค้า', tab:'businesses'},
  moderator: {label:'เจ้าหน้าที่ตรวจเนื้อหา', tab:'safety'}
});

function capability(route) {
  if (/^\/api\/admin\/(?:places|place-media|uploads)(?:\/|$)/.test(route)) return 'editor';
  if (/^\/api\/admin\/(?:businesses|business-submissions|business-media|shop-pages|sme-stats)(?:\/|$)/.test(route)) return 'business';
  if (/^\/api\/admin\/(?:reviews|review-media|safety-reports|safety-media|support)(?:\/|$)/.test(route)) return 'moderator';
  return 'admin';
}

function allowed(role, permission) {
  return role === 'admin' || role === permission;
}

function canAssign(role) {
  return ['editor','business','moderator'].includes(role);
}

function publicAccount(row) {
  if (!row) return null;
  return {id:row.id, username:row.username, name:row.name, role:row.role,
    label:roles[row.role].label, tab:roles[row.role].tab, status:row.status};
}

module.exports = {roles, capability, allowed, canAssign, publicAccount};
