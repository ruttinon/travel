'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const root = path.join(__dirname, '..');

function environment(dir, options = {}) {
  return {...process.env, UNFOLD_DATA_DIR:dir, UNFOLD_STAGING:'0', UNFOLD_PREVIEW_ROLES:'0',
    UNFOLD_NO_BROWSER:'1', UNFOLD_SEED_CHIANG_MAI:'0', TRAVAL_ENABLE_DEMO_AUTH:'0', PORT:'0', ...options};
}

async function start(dir, options) {
  const child = spawn(process.execPath, ['server.js'], {cwd:root, env:environment(dir,options)});
  return new Promise((resolve,reject) => {
    let stdout = '', stderr = '';
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Server did not start')); }, 15000);
    child.stderr.on('data',data => { stderr += data; });
    child.on('error',error => { clearTimeout(timeout); reject(error); });
    child.on('exit',() => { clearTimeout(timeout); reject(new Error('Startup failed: '+stderr)); });
    child.stdout.on('data',data => {
      stdout += data;
      const url = stdout.match(/\[READY\] unfold v2\.7\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (url && stdout.includes('Press Ctrl+C to stop.')) {
        clearTimeout(timeout);
        const setup = stdout.match(/\[FIRST TIME SETUP\][\s\S]*?\n\s+([a-f0-9]{18})/)?.[1];
        resolve({child,url,setup});
      }
    });
  });
}

function stop(server) {
  if (!server || server.child.exitCode !== null || server.child.signalCode) return;
  return new Promise(resolve => {
    server.child.once('exit',resolve);
    server.child.kill();
  });
}

async function request(server, route, expected, {method='GET',cookie,body,headers={}}={}) {
  const response = await fetch(server.url+route,{
    method,
    headers:{...headers,...(cookie?{Cookie:cookie}:{}), ...(body ? {'Content-Type':'application/json'}:{})},
    body:body ? JSON.stringify(body) : undefined
  });
  assert.equal(response.status,expected,method+' '+route);
  const data = response.headers.get('content-type')?.includes('json') ? await response.json() : null;
  return {data,cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers};
}

test('team account changes are authorized, audited and invalidate existing sessions',async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'goaround-team-'));
  let server;
  try {
    server = await start(dir);
    await request(server,'/preview.html',404);
    await request(server,'/api/local-preview/accounts',404);
    const master = await request(server,'/api/admin/setup',201,{method:'POST',
      body:{setupToken:server.setup,password:'Master test pass 2026'}});
    const staff = await request(server,'/api/admin/staff',201,{method:'POST',cookie:master.cookie,
      body:{username:'guide-editor',name:'Guide Editor',role:'editor',password:'Staff test pass 2026'}});
    const {id} = staff.data.staff;
    const loginRoute = '/api/admin/login';
    const original = {username:'guide-editor',password:'Staff test pass 2026'};
    const editor = await request(server,loginRoute,200,{method:'POST',body:original});
    assert.equal(editor.data.admin.id,id);
    await request(server,'/api/admin/staff',403,{cookie:editor.cookie});
    await request(server,'/api/admin/reviews',403,{cookie:editor.cookie});
    const draft = await request(server,'/api/admin/places',201,{method:'POST',cookie:editor.cookie,
      body:{en:'Team Hiking Stop',th:'สถานที่ทดสอบของทีม',locEn:'Chiang Mai',locTh:'เชียงใหม่',
        category:'nature',region:'north',lat:18.788,lon:98.988,status:'draft'}});
    const events = await request(server,'/api/admin/audit',200,{cookie:master.cookie});
    const create = events.data.events.find(event => event.action==='place.create');
    assert.equal(create.actorId,id);
    assert.equal(create.entityId,draft.data.place.id);
    const update = body => request(server,'/api/admin/staff/'+id,200,{method:'PATCH',cookie:master.cookie,body});
    await update({role:'moderator',password:'Rotated staff pass 2026'});
    await request(server,'/api/admin/places',401,{cookie:editor.cookie});
    await request(server,loginRoute,401,{method:'POST',body:original});
    const rotated = {...original,password:'Rotated staff pass 2026'};
    const moderator = await request(server,loginRoute,200,{method:'POST',body:rotated});
    await request(server,'/api/admin/reviews',200,{cookie:moderator.cookie});
    await request(server,'/api/admin/places',403,{cookie:moderator.cookie});
    await update({status:'suspended'});
    await request(server,'/api/admin/reviews',401,{cookie:moderator.cookie});
    await request(server,loginRoute,401,{method:'POST',body:rotated});
  } finally {
    await stop(server);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('isolated preview accounts use ordinary sessions and preview data cannot go live',async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'goaround-preview-'));
  let server;
  try {
    server = await start(dir,{UNFOLD_PREVIEW_ROLES:'1'});
    await request(server,'/preview.html',200);
    const list = await request(server,'/api/local-preview/accounts',200);
    assert.match(list.headers.get('cache-control'),/no-store/);
    assert.equal(list.data.accounts.length,6);
    for (const account of list.data.accounts) {
      if (account.kind==='admin') {
        const answer = await request(server,'/api/admin/login',200,{method:'POST',
          body:{username:account.username,password:account.password}});
        assert.equal(answer.data.admin.role,account.role);
        const allowed = {
          editor:'/api/admin/places', moderator:'/api/admin/reviews',
          business:'/api/admin/businesses',admin:'/api/admin/staff'
        }[account.role];
        const work = await request(server,allowed,200,{cookie:answer.cookie});
        if(account.role==='admin') assert.equal(work.data.staff.length,3);
      } else {
        const answer = await request(server,'/api/auth/login',200,{method:'POST',
          body:{email:account.username,password:account.password}});
        const info = await request(server,'/api/business/me',200,{cookie:answer.cookie});
        assert.equal(info.data.user.id,account.id);
        if (account.role==='owner') {
          assert.equal(info.data.business.status,'approved');
          assert.equal(info.data.places[0].id,'preview-shop');
        } else {
          assert.equal(info.data.business,null);
        }
        await request(server,'/api/admin/staff',401,{cookie:answer.cookie});
      }
    }
    await stop(server);
    server = null;
    const staging = spawnSync(process.execPath,['server.js'],{cwd:root,encoding:'utf8',timeout:15000,
      env:environment(dir,{UNFOLD_STAGING:'1',UNFOLD_PUBLIC_URL:'https://goaround.example'})});
    assert.notEqual(staging.status,0);
    assert.match(staging.stderr,/Preview-role databases cannot be used in staging/);
  } finally {
    await stop(server);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});


test('admin searches find users and businesses that are older than the legacy list limits',async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-admin-queue-'));
  let server;
  try{
    server=await start(dir);
    const {cookie}=await request(server,'/api/admin/setup',201,{method:'POST',
      body:{setupToken:server.setup,password:'Master test pass 2026'}});
    const db=new DatabaseSync(path.join(dir,'unfold.sqlite'));
    try{
      db.exec('BEGIN');
      const addUser=db.prepare('INSERT INTO users(id,name,email,salt,password_hash,created_at) VALUES(?,?,?,?,?,?)');
      const addBusiness=db.prepare('INSERT INTO businesses(id,owner_id,name,type,contact_email,created_at,updated_at) VALUES(?,?,?,?,?,?,?)');
      const addProposal=db.prepare("INSERT INTO business_submissions(id,business_id,action,status,payload_json,created_at,updated_at) VALUES(?,?,'create','pending',?,?,?)");
      for(let i=0;i<305;i++){
        const user='user-'+i,business='business-'+i;
        const name=i?'Sample account '+i:'Older account';
        const email='test-'+i+'@example.test';
        const stamp=i?'2026-01-02T00:00:00.000Z':'2026-01-01T00:00:00.000Z';
        addUser.run(user,name,email,'test','unused',stamp);
        addBusiness.run(business,user,i?'Shop '+i:'Older shop','food',email,stamp,stamp);
        addProposal.run('proposal-'+i,business,JSON.stringify({th:i?'คำขอทดสอบ':'คำขอเก่าสุด'}),stamp,stamp);
      }
      db.exec('COMMIT');
    }finally{db.close();}
    const query=route=>request(server,route,200,{cookie}).then(result=>result.data);
    const first=await query('/api/admin/users?limit=25');
    assert.equal(first.pagination.total,305);
    assert.equal(first.users.length,25);
    assert.ok(first.users.every(user=>user.id!=='user-0'));
    const older=await query('/api/admin/users?limit=25&page=13');
    assert.equal(older.users.at(-1).id,'user-0');
    const search=await query('/api/admin/users?q=Older%20account');
    assert.deepEqual(search.users.map(user=>user.id),['user-0']);
    const businesses=await query('/api/admin/businesses?q=Older%20shop&page=2&limit=25');
    assert.deepEqual(businesses.businesses.map(b=>b.id),['business-0']);
    assert.equal(businesses.pagination.page,1);
    const proposals=await query('/api/admin/business-submissions?limit=25&page=13');
    assert.equal(proposals.submissions.at(-1).id,'proposal-0');
    assert.equal(proposals.pagination.total,305);
    await request(server,'/api/admin/users?page=-1',400,{cookie});
  }finally{
    await stop(server);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('admin can enable two-step verification and use a recovery code only once', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-mfa-'));
  let server;
  const password='Master test pass 2026';
  const url='/api/admin/security/mfa';
  try{
    server=await start(dir);
    const first=await request(server,'/api/admin/setup',201,{method:'POST',body:{setupToken:server.setup,password}});
    const enrollment=await request(server,url,201,{method:'POST',cookie:first.cookie,body:{action:'begin',password}});
    const {codeAt}=require('../backend/admin-mfa');
    assert.equal(codeAt(Buffer.from('12345678901234567890'),1),'287082');
    const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits=[...enrollment.data.secret].map(char=>alphabet.indexOf(char).toString(2).padStart(5,'0')).join('');
    const secret=Buffer.from(bits.match(/.{8}/g).map(byte=>parseInt(byte,2)));
    const time=Math.floor(Date.now()/30000);
    const enabled=await request(server,url,200,{method:'POST',cookie:first.cookie,
      body:{action:'enable',password,code:codeAt(secret,time)}});
    assert.equal(enabled.data.recoveryCodes.length,8);
    await request(server,url,401,{cookie:first.cookie});
    assert.equal((await request(server,url,200,{cookie:enabled.cookie})).data.enabled,true);
    await request(server,'/api/admin/login',401,{method:'POST',body:{password}});
    await request(server,'/api/admin/login',401,{method:'POST',body:{password,mfaCode:codeAt(secret,time)}});
    await request(server,'/api/admin/login',200,{method:'POST',body:{password,mfaCode:codeAt(secret,time+1)}});
    const recovery=enabled.data.recoveryCodes[0];
    const login=await request(server,'/api/admin/login',200,{method:'POST',body:{password,mfaCode:recovery}});
    await request(server,'/api/admin/login',401,{method:'POST',body:{password,mfaCode:recovery}});
    await request(server,url,200,{method:'POST',cookie:login.cookie,
      body:{action:'disable',password,code:enabled.data.recoveryCodes[1]}});
    await request(server,'/api/admin/login',200,{method:'POST',body:{password}});
  }finally{await stop(server);fs.rmSync(dir,{recursive:true,force:true});}
});

test('place managers can import drafts, find them on later pages and apply reversible bulk changes',async ()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-places-batch-'));
  let server;
  try{
    server=await start(dir);
    const {cookie}=await request(server,'/api/admin/setup',201,{method:'POST',body:{setupToken:server.setup,password:'Master test pass 2026'}});
    const places=Array.from({length:27},(_,index)=>({
      id:'batch-place-'+String(index).padStart(2,'0'),en:'Batch Place '+index,th:'สถานที่นำเข้า '+index,
      locEn:'Chiang Mai',locTh:'เชียงใหม่',category:'culture',region:'north',province:'TH-50',
      checkedOn:index===0?'2020-01-01':''
    }));
    const add=await request(server,'/api/admin/places/import',201,{method:'POST',cookie,body:{places}});
    assert.equal(add.data.imported,27);
    const search=await request(server,'/api/admin/places?status=draft&province=TH-50&q=Batch%20Place&page=2',200,{cookie});
    assert.equal(search.data.pagination.total,27);
    assert.equal(search.data.places.length,2);
    const stale=await request(server,'/api/admin/places?freshness=stale&province=TH-50',200,{cookie});
    assert.deepEqual(stale.data.places.map(place=>place.id),['batch-place-00']);
    const csv=await request(server,'/api/admin/places/export?status=draft&province=TH-50',200,{cookie});
    assert.match(csv.headers.get('content-disposition'),/goaround-places\.csv/);
    const exported=await fetch(server.url+'/api/admin/places/export?q=Batch%20Place%2026',{headers:{Cookie:cookie}});
    const csvText=await exported.text();
    assert.match(csvText,/batch-place-26/);
    assert.doesNotMatch(csvText,/batch-place-25/);
    const ids=search.data.places.map(place=>place.id);
    await request(server,'/api/admin/places/bulk',404,{method:'POST',cookie,body:{action:'archive',ids:[ids[0],'absent-place']}});
    const unchanged=await request(server,'/api/admin/places/'+ids[0],200,{cookie});
    assert.equal(unchanged.data.place.status,'draft');
    for(const action of ['archive','restore']){
      const edit=await request(server,'/api/admin/places/bulk',200,{method:'POST',cookie,body:{action,ids}});
      assert.equal(edit.data.changed,2);
      const verify=await request(server,'/api/admin/places/'+ids[0],200,{cookie});
      assert.equal(verify.data.place.status,action==='archive'?'archived':'draft');
    }
  }finally{await stop(server);fs.rmSync(dir,{recursive:true,force:true});}
});

test('support requests stay with their account, reach moderators, and are cleared after account deletion',async ()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-support-'));
  let server;
  try{
    server=await start(dir);
    const master=await request(server,'/api/admin/setup',201,{method:'POST',body:{setupToken:server.setup,password:'Master test pass 2026'}});
    await request(server,'/api/admin/staff',201,{method:'POST',cookie:master.cookie,
      body:{username:'support-team',name:'Support Team',role:'moderator',password:'Staff test pass 2026'}});
    const reporter=await request(server,'/api/auth/register',201,{method:'POST',body:{name:'Reporter',email:'reporter@example.test',password:'Account test pass 2026'}});
    const other=await request(server,'/api/auth/register',201,{method:'POST',body:{name:'Other User',email:'other@example.test',password:'Another test pass 2026'}});
    const created=await request(server,'/api/support/cases',201,{method:'POST',cookie:reporter.cookie,
      body:{category:'review',title:'Review request',message:'Please check my review.'}});
    const id=created.data.case.id;
    await request(server,'/api/support/cases/'+id,404,{cookie:other.cookie});
    const moderator=await request(server,'/api/admin/login',200,{method:'POST',body:{username:'support-team',password:'Staff test pass 2026'}});
    const queue=await request(server,'/api/admin/support/cases?status=open',200,{cookie:moderator.cookie});
    assert.equal(queue.data.cases[0].id,id);
    await request(server,'/api/admin/support/cases/'+id,200,{method:'POST',cookie:moderator.cookie,
      body:{status:'closed',message:'The review decision was checked.'}});
    const result=await request(server,'/api/me/account/export',200,{cookie:reporter.cookie});
    assert.equal(result.data.supportCases[0].messages.length,2);
    await request(server,'/api/support/cases/'+id,409,{method:'POST',cookie:reporter.cookie,body:{message:'Another message'}});
    const image='data:image/webp;base64,'+fs.readFileSync(path.join(root,'assets','terraced-fields.webp')).toString('base64');
    const uploaded=await request(server,'/api/reviews/upload',201,{method:'POST',cookie:reporter.cookie,body:{dataUrl:image}});
    const file=path.join(dir,'review-media',path.basename(uploaded.data.url));
    assert.equal(fs.existsSync(file),true);
    await request(server,'/api/me/account',200,{method:'DELETE',cookie:reporter.cookie});
    assert.equal(fs.existsSync(file),false);
    await request(server,'/api/admin/support/cases/'+id,404,{cookie:moderator.cookie});
  }finally{await stop(server);fs.rmSync(dir,{recursive:true,force:true});}
});
