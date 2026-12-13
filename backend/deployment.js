'use strict';
const {isIP} = require('node:net');
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const publicMode = process.env.UNFOLD_STAGING === '1';
const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
let origin;
if (publicMode) {
  try { origin = new URL(process.env.UNFOLD_PUBLIC_URL); } catch {}
  if (!origin || origin.protocol !== 'https:' || origin.origin !== process.env.UNFOLD_PUBLIC_URL) {
    throw new Error('UNFOLD_STAGING requires an HTTPS origin in UNFOLD_PUBLIC_URL without a trailing slash');
  }
  if (!process.env.UNFOLD_DATA_DIR) throw new Error('UNFOLD_STAGING requires UNFOLD_DATA_DIR');
  if (process.env.TRAVAL_ENABLE_DEMO_AUTH === '1') throw new Error('Demo authentication is unavailable in staging');
}
function isSecure(req) {
  return Boolean(req.socket.encrypted || (publicMode && loopback.has(req.socket.remoteAddress) &&
    req.headers['x-forwarded-proto'] === 'https'));
}
function allowsHost(req) {
  const host = (req.headers.host || '').toLowerCase();
  return publicMode ? host === origin.host.toLowerCase() && isSecure(req) : localHost.test(host);
}
function allowsOrigin(req) {
  if (!req.headers.origin) return true;
  let source;
  try { source = new URL(req.headers.origin); } catch { return false; }
  return publicMode ? source.origin === origin.origin :
    source.host === req.headers.host && ['http:', 'https:'].includes(source.protocol);
}
function address(req) {
  const forwarded = req.headers['x-forwarded-for'];
  return publicMode && isSecure(req) && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress || 'local';
}
module.exports = {publicMode, publicUrl: origin?.origin, allowsHost, allowsOrigin, isSecure, address};
