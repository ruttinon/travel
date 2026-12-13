'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const root = path.join(__dirname,'..');
const origin = 'https://goaround.example';

function launch(dir, stub, overrides) {
  return new Promise((resolve,reject) => {
    const child = spawn(process.execPath,['--require',stub,'server.js'],{
      cwd:root,env:{...process.env,UNFOLD_STAGING:'1',UNFOLD_PUBLIC_URL:origin,UNFOLD_DATA_DIR:dir,
        UNFOLD_PREVIEW_ROLES:'0',TRAVAL_ENABLE_DEMO_AUTH:'0',TRAVAL_FACEBOOK_APP_ID:'12345678',
        TRAVAL_FACEBOOK_APP_SECRET:'test-secret',TRAVAL_GOOGLE_CLIENT_ID:'',PORT:'0',UNFOLD_NO_BROWSER:'1',
        UNFOLD_RESEND_API_KEY:'test-email-key',UNFOLD_EMAIL_FROM:'team@goaround.example',...overrides}
    });
    let stdout = '', stderr = '';
    const timer = setTimeout(()=>{child.kill();reject(new Error('Startup timed out'));},15000);
    child.stdout.on('data',chunk=>{
      stdout += chunk;
      const base = stdout.match(/\[READY\] unfold v2\.7\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (base) { clearTimeout(timer); resolve({base,child}); }
    });
    child.stderr.on('data',chunk=>{stderr+=chunk;});
    child.on('exit',()=>{clearTimeout(timer);reject(new Error(stderr));});
    child.on('error',error=>{clearTimeout(timer);reject(error);});
  });
}

for (const local of [false,true]) {
  test((local?'Local':'HTTPS')+' Facebook sign-in uses the app callback and reuses the provider account',async () => {
    const site = local?'http://localhost:58255':origin;
    const host = new URL(site).host;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'goaround-facebook-'));
    const stub = path.join(tmp,'provider.cjs');
    fs.writeFileSync(stub,JSON.stringify(null).replace('null',`
      global.fetch = async (address, options) => {
        const url = new URL(address);
        if (url.hostname==='api.resend.com') return Response.json({id:'mail-test'});
        if (url.hostname!=='graph.facebook.com') throw new Error('Unexpected network request');
        if (url.pathname.endsWith('/oauth/access_token')) {
          if(url.searchParams.get('client_secret')!=='test-secret' ||
              url.searchParams.get('redirect_uri')!==(process.env.UNFOLD_PUBLIC_URL||process.env.TRAVAL_FACEBOOK_LOCAL_URL)+'/api/auth/facebook/callback') {
            return new Response('{}',{status:400});
          }
          return Response.json({access_token:url.searchParams.get('code')});
        }
        if (url.pathname.endsWith('/me') && /^[a-f0-9]{64}$/.test(url.searchParams.get('appsecret_proof'))) {
          if(options.headers.Authorization==='Bearer existing-email') {
            return Response.json({id:'33',name:'Another traveler',email:'account@example.test'});
          }
          if(options.headers.Authorization==='Bearer repeat-sign-in') {
            return Response.json({id:'22',name:'Facebook traveler'});
          }
          return Response.json({id:'22',name:'Facebook traveler',email:'new@example.test'});
        }
        return new Response('{}',{status:404});
      };
  `));
    let run;
    try {
      const settings = local ? {
        UNFOLD_STAGING:'0',UNFOLD_PUBLIC_URL:'',UNFOLD_PREVIEW_ROLES:'1',TRAVAL_FACEBOOK_LOCAL_URL:site,
        UNFOLD_RESEND_API_KEY:'',UNFOLD_EMAIL_FROM:''
      } : {};
      run = await launch(path.join(tmp,'data'),stub,settings);
      const call = (route,{cookie,body,requestHost=host,forwarded}={}) => new Promise((resolve,reject) => {
        const request = http.request(run.base+route,{
          method:body?'POST':'GET',headers:{Host:requestHost,
            ...(local?{}:{'X-Forwarded-Proto':'https'}),
            ...(forwarded?{'X-Forwarded-For':forwarded}:{}),
            ...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json',Origin:site}:{})}
        },response => {
          const chunks = [];
          response.on('data',chunk=>chunks.push(chunk));
          response.on('end',() => {
            const headers = new Headers();
            for (const [name,value] of Object.entries(response.headers)) {
              if (Array.isArray(value)) value.forEach(entry=>headers.append(name,entry));
              else headers.set(name,value);
            }
            resolve(new Response(Buffer.concat(chunks),{status:response.statusCode,headers}));
          });
          response.on('error',reject);
        });
        request.on('error',reject);
        request.end(body?JSON.stringify(body):undefined);
      });
      const conf = await call('/api/auth/config');
      assert.equal(conf.status,200);
      assert.equal((await conf.json()).facebookEnabled,true);
      if(local){
        const other=await call('/api/auth/config',{requestHost:'127.0.0.1:58255'});
        assert.equal((await other.json()).facebookEnabled,false);
        const proxy=await call('/api/auth/facebook/start',{forwarded:'203.0.113.1'});
        assert.equal(proxy.status,503);
      }
      const begin = async () => {
        const response = await call('/api/auth/facebook/start?source=register&next=%2Fbusiness.html');
        assert.equal(response.status,303);
        const dialog = new URL(response.headers.get('location'));
        assert.equal(dialog.origin,'https://www.facebook.com');
        assert.equal(dialog.searchParams.get('redirect_uri'),site+'/api/auth/facebook/callback');
        assert.equal(dialog.searchParams.get('scope'),'email');
        assert.ok(!dialog.searchParams.has('client_secret'));
        const state = dialog.searchParams.get('state');
        const cookie = response.headers.get('set-cookie');
        assert.match(cookie,local?/HttpOnly; SameSite=Lax/:/HttpOnly; Secure; SameSite=Lax/);
        return {state,cookie:cookie.split(';')[0]};
      };
      const finish = (flow,code) => call('/api/auth/facebook/callback?'+new URLSearchParams({state:flow.state,code}),flow);
      const first = await begin();
      const result = await finish(first,'new-sign-in');
      assert.equal(result.status,303);
      assert.equal(result.headers.get('location'),'/business.html');
      const cookie = result.headers.getSetCookie().find(value=>value.startsWith('unfold_user=')).split(';')[0];
      assert.ok(result.headers.getSetCookie().some(value=>value.startsWith('goaround_facebook_flow=;')));
      const profile = (await (await call('/api/auth/me',{cookie})).json()).user;
      assert.equal(profile.provider,'facebook');
      assert.equal(profile.email,'new@example.test');
      assert.equal(profile.emailVerified,false);
      const repeat = await finish(await begin(),'repeat-sign-in');
      const repeatCookie = repeat.headers.getSetCookie().find(value=>value.startsWith('unfold_user=')).split(';')[0];
      assert.equal((await (await call('/api/auth/me',{cookie:repeatCookie})).json()).user.id,profile.id);
      const expired = await finish(first,'new-sign-in');
      assert.match(expired.headers.get('location'),/facebook=expired/);
      assert.equal(expired.headers.getSetCookie().length,0);

      const emailUser = await call('/api/auth/register',{body:{name:'Email traveler',email:'account@example.test',password:'A local test password'}});
      assert.equal(emailUser.status,201);
      const existing = await finish(await begin(),'existing-email');
      assert.match(existing.headers.get('location'),/^\/register.html\?facebook=existing/);
      assert.ok(existing.headers.getSetCookie().every(value=>!value.startsWith('unfold_user')));
    } finally {
      if (run && run.child.exitCode===null) {
        await new Promise(resolve=>{run.child.once('exit',resolve);run.child.kill();});
      }
      fs.rmSync(tmp,{recursive:true,force:true});
    }
  });
}
