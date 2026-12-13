'use strict';

const crypto = require('node:crypto');

const API_VERSION = 'v27.0';
const CALLBACK_PATH = '/api/auth/facebook/callback';
const COOKIE_NAME = 'goaround_facebook_flow';
const FLOW_SECONDS = 600;
const MAX_FLOWS = 512;

function flowCookie(value, maxAge, secure) {
  return COOKIE_NAME+'='+value+'; Path='+CALLBACK_PATH+'; Max-Age='+maxAge+
    '; HttpOnly'+(secure?'; Secure':'')+'; SameSite=Lax';
}
function random() {
  return crypto.randomBytes(32).toString('hex');
}
function graphUrl(path, params) {
  return 'https://graph.facebook.com/'+API_VERSION+path+'?'+new URLSearchParams(params);
}
function safeNext(path) {
  return typeof path==='string' && path.length<=512 && /^\/(?![\/\\])[\w\-./#?=&%]*$/.test(path) ? path : '/profile.html';
}

function localhostOrigin(value) {
  try {
    const url = new URL(value);
    if (url.origin===value && url.protocol==='http:' && url.hostname==='localhost' && url.port) return url;
  } catch {}
  return null;
}

function createFacebookAuth({publicUrl, previewEnabled=false}, env = process.env) {
  const appId = env.TRAVAL_FACEBOOK_APP_ID?.trim();
  const secret = env.TRAVAL_FACEBOOK_APP_SECRET?.trim();
  const secure = Boolean(publicUrl?.startsWith('https://'));
  const local = !publicUrl&&previewEnabled ? localhostOrigin(env.TRAVAL_FACEBOOK_LOCAL_URL) : null;
  const origin = secure ? publicUrl : local?.origin;
  const enabled = Boolean(origin && /^\d{5,30}$/.test(appId||'') && secret);
  const redirectUri = origin+CALLBACK_PATH;
  const flows = new Map();

  function start(params) {
    const now = Date.now();
    for (const [state, flow] of flows) {
      if (flow.expires<=now) flows.delete(state);
    }
    if (flows.size>=MAX_FLOWS) flows.delete(flows.keys().next().value);
    const state = random();
    const browserKey = random();
    flows.set(state,{browserKey, next:safeNext(params.get('next')),
      page:params.get('source')==='register'?'/register.html':'/login.html',
      expires:now+FLOW_SECONDS*1000});
    const query = new URLSearchParams({
      client_id:appId, redirect_uri:redirectUri, response_type:'code', scope:'email', state
    });
    if(params.get('retry')==='email') query.set('auth_type','rerequest');
    return {
      url:'https://www.facebook.com/'+API_VERSION+'/dialog/oauth?'+query,
      cookie:flowCookie(browserKey,FLOW_SECONDS,secure)
    };
  }

  function consume(state, cookie) {
    const flow = flows.get(state);
    const presented = (cookie||'').match(/(?:^|;\s*)goaround_facebook_flow=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!flow || flow.expires<=Date.now() || !presented ||
        !crypto.timingSafeEqual(Buffer.from(flow.browserKey,'hex'),Buffer.from(presented,'hex'))) return null;
    flows.delete(state);
    return {next:flow.next,page:flow.page};
  }

  async function account(code) {
    if (typeof code!=='string' || !code || code.length>4096) throw new Error('Invalid Facebook authorization code');
    const options = {redirect:'error',signal:AbortSignal.timeout(8000)};
    const exchange = await fetch(graphUrl('/oauth/access_token',{
      client_id:appId, client_secret:secret, redirect_uri:redirectUri, code
    }),options);
    if (!exchange.ok) throw new Error('Facebook authorization could not be completed');
    const {access_token:token} = await exchange.json();
    if (typeof token!=='string'||!token) throw new Error('Missing Facebook access token');
    const proof = crypto.createHmac('sha256',secret).update(token).digest('hex');
    const result = await fetch(graphUrl('/me',{fields:'id,name,email,picture',appsecret_proof:proof}),{
      ...options,headers:{Authorization:'Bearer '+token}
    });
    if (!result.ok) throw new Error('Facebook profile could not be read');
    const profile = await result.json();
    if (typeof profile.id!=='string' || !/^\d{1,40}$/.test(profile.id)) throw new Error('Facebook account ID unavailable');
    const picture = profile.picture?.data;
    const avatarUrl = !picture?.is_silhouette && typeof picture?.url==='string' && /^https:\/\//.test(picture.url) ? picture.url : '';
    return {providerId:'meta:'+appId+':'+profile.id,email:profile.email,name:profile.name,avatarUrl};
  }

  return {enabled,localHost:local?.host,start,consume,account,clearCookie:flowCookie('',0,secure)};
}

module.exports = {createFacebookAuth};
