'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const ROOT=path.resolve(__dirname,'..');
const IMG=fs.readFileSync(path.join(ROOT,'assets','terraced-fields.webp'));
async function launch(data){return new Promise((resolve,reject)=>{
  const proc=spawn(process.execPath,['server.js'],{cwd:ROOT,env:{...process.env,UNFOLD_DATA_DIR:data,PORT:'0',UNFOLD_NO_BROWSER:'1'},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='',done=false;const timer=setTimeout(()=>reject(new Error('Startup timeout '+stdout+' '+stderr)),15000);
  proc.stdout.on('data',chunk=>{stdout+=chunk.toString();const url=stdout.match(/\[READY\] unfold v2\.7\s+(http:\/\/127\.0\.0\.1:\d+)/);if(url&&!done){done=true;setTimeout(()=>{clearTimeout(timer);resolve({proc,base:url[1],setup:stdout.match(/\[FIRST TIME SETUP\][\s\S]*?\n\s+([a-f0-9]{18})/)?.[1],get output(){return stdout+stderr}})},200)}});
  proc.stderr.on('data',chunk=>stderr+=chunk.toString());proc.on('error',reject);proc.on('exit',code=>{if(!done)reject(new Error('Server exited '+code+': '+stdout+stderr))});
})}
async function req(base,url,{method='GET',cookie,body,origin}={}){const headers={};if(cookie)headers.cookie=cookie;if(body!==undefined)headers['Content-Type']='application/json';if(origin)headers.origin=origin;const res=await fetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});let data={};try{data=await res.json()}catch{}return {status:res.status,data,cookie:res.headers.get('set-cookie')?.split(';')[0]}}
const validPlace=(name='Local food stand')=>({en:name,th:'ร้านท้องถิ่น',locEn:'Chiang Mai, Thailand',locTh:'เชียงใหม่',category:'food',region:'north',lat:18.85,lon:98.98,visit:'1 hour',storyEn:'Local neighborhood food, test only',storyTh:'ข้อมูลทดสอบ',priceFrom:80,currency:'THB',photo:'',gallery:[],featured:true,status:'published'});
async function user(base,email){let x=await req(base,'/api/auth/register',{method:'POST',body:{name:email.split('@')[0],email,password:'a-long-test-password-2026'}});assert.equal(x.status,201,JSON.stringify(x.data));return x.cookie}
async function verified(base,cookie,run,email){let timer=0,token;while(timer<20){token=run.output.match(new RegExp('\\[DEV MAIL VERIFY\\] '+email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' http://[^\\s]+\\?verify=([a-f0-9]{64})'))?.[1];if(token)break;await new Promise(r=>setTimeout(r,50));timer++}assert.ok(token,'verification token shown in server stdout');const result=await req(base,'/api/auth/verify',{method:'POST',body:{token}});assert.equal(result.status,200)}
async function adminSetup(run){const r=await req(run.base,'/api/admin/setup',{method:'POST',body:{setupToken:run.setup,password:'a-very-long-admin-password-2026'}});assert.equal(r.status,201);return r.cookie}
async function upload(base,cookie,url='/api/business/uploads'){const result=await req(base,url,{method:'POST',cookie,body:{dataUrl:'data:image/webp;base64,'+IMG.toString('base64')}});assert.equal(result.status,201,JSON.stringify(result.data));return result.data.url}
async function registerBusiness(base,cookie,name='Lanna Home'){const r=await req(base,'/api/business/register',{method:'POST',cookie,body:{name,type:'stay',contactEmail:name.toLowerCase().replaceAll(' ','')+'@example.com',phone:'+66 81 999 9988',website:'https://example.com',description:'A small family-owned local business'}});assert.equal(r.status,201,JSON.stringify(r.data));return r.data.business.id}
async function stop(run){if(run?.proc?.exitCode===null){run.proc.kill();await new Promise(resolve=>run.proc.once('exit',resolve))}}



test('PromptPay amount and CRC match the Thai QR byte format',()=>{
  const {promptPayPayload,promptPayImage}=require('../backend/promptpay');
  const payload='00020101021229370016A0000006770101110113006699000000053037645406129.505802TH6304BF51';
  assert.equal(promptPayPayload('+66 99 000 0000',12950),payload);
  assert.throws(()=>promptPayPayload('invalid',12950),RangeError);
  assert.throws(()=>promptPayPayload('0990000000',1.5),RangeError);
  assert.match(promptPayImage('0990000000',12950),/^data:image\/gif;base64,R0lGOD/);
});

test('verified owners claim an OSM listing, buy a promotion, and get a receipt after bank review',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-promo-'));
  let run;
  try{
    const file=path.join(dir,'place.ndjson.gz');
    fs.writeFileSync(file,require('node:zlib').gzipSync(JSON.stringify({
      id:'osm-n123456',en:'Promotion Cafe',th:'',kind:'cafe',category:'food',lat:18.8,lon:98.9,
      province:'TH-50',provinceEn:'Chiang Mai',provinceTh:'Chiang Mai',region:'north'
    })+'\n'));
    const osm=require('../backend/osm-places');
    assert.equal(osm.importFile(dir,file).count,1);
    osm.close();
    run=await launch(dir);
    const {base}=run;
    const admin=await adminSetup(run);
    const owner=await user(base,'promotion-owner@example.com');
    const other=await user(base,'promotion-other@example.com');
    const ownerId=await registerBusiness(base,owner,'Promotion Cafe');
    const otherId=await registerBusiness(base,other,'Other Cafe');
    const adminBase='/api/admin/promotions',ownerBase='/api/business/promotions';
    const request=async(url,status,options)=>{
      const res=await req(base,url,options);
      assert.equal(res.status,status,JSON.stringify(res.data)+' '+url);
      return res.data;
    };
    const post=(url,status,cookie,body)=>request(url,status,{method:'POST',cookie,body});
    const placeId='osm-n123456';
    const claim={action:'claim',placeId,evidence:'Registered operator with a published telephone number and business documents for review.'};
    await post('/api/business/submissions',403,owner,claim);
    await verified(base,owner,run,'promotion-owner@example.com');
    await verified(base,other,run,'promotion-other@example.com');
    for(const id of [ownerId,otherId])await post('/api/admin/businesses/'+id+'/decision',200,admin,{status:'approved'});

    await request(adminBase,401);
    await request(ownerBase,401);
    const staff=await post('/api/admin/staff',201,admin,{username:'finance-forbidden',name:'Editor',role:'editor',password:'test-editor-password-123'});
    assert.equal(staff.staff.role,'editor');
    const staffLogin=await req(base,'/api/admin/login',{method:'POST',body:{username:'finance-forbidden',password:'test-editor-password-123'}});
    assert.equal(staffLogin.status,200);
    await request(adminBase,403,{cookie:staffLogin.cookie});

    assert.deepEqual((await request(ownerBase,200,{cookie:owner})).places,[]);
    const created=await post('/api/business/submissions',201,owner,claim);
    assert.equal(created.submission.payload.en,'Promotion Cafe');
    const sub='/api/business/submissions/'+created.submission.id;
    await post(sub+'/submit',200,owner);
    const queue=await request('/api/admin/business-submissions',200,{cookie:admin});
    assert.ok(queue.submissions.find(item=>item.id===created.submission.id));
    const claimPath='/api/admin/business-submissions/'+created.submission.id+'/decision';
    await post(claimPath,200,admin,{status:'approved'});
    const {places}=await request(ownerBase,200,{cookie:owner});
    assert.deepEqual(places,[{id:placeId,name:'Promotion Cafe'}]);
    await post('/api/business/submissions',409,other,claim);

    await post(adminBase+'/settings',400,admin,{phone:'invalid',receiverLabel:'Test'});
    const receive=await post(adminBase+'/settings',200,admin,{phone:'0990000000',receiverLabel:'Test receiver'});
    assert.match(receive.recipientLast4,/0000$/);
    assert.ok(!JSON.stringify(receive).includes('0990000000'));
    const offer={name:'Featured week',description:'Test',amount:'129.50',durationDays:7,active:true};
    const {package:pack}=await post(adminBase+'/packages',201,admin,offer);
    const purchase={placeId,packageId:pack.id,headline:'Cafe headlines',message:'Promotion copy'};
    await post(ownerBase,403,other,purchase);
    const {order}=await post(ownerBase,201,owner,purchase);
    await post(ownerBase,409,owner,purchase);
    await request(adminBase+'/packages/'+pack.id,200,{method:'PUT',cookie:admin,body:{...offer,amount:'200',durationDays:14,active:false}});
    const ownerOrder=ownerBase+'/orders/'+order.id;
    const adminOrder=adminBase+'/orders/'+order.id;
    assert.equal(order.amount,'129.50');
    assert.equal(order.durationDays,7);
    await request(ownerOrder+'/qr',404,{cookie:other});
    const qr=await request(ownerOrder+'/qr',200,{cookie:owner});
    assert.equal(qr.amount,'129.50');
    assert.match(qr.qr,/^data:image\/gif;base64,/);
    await request(ownerOrder+'/receipt',409,{cookie:owner});
    const getFeatured=async()=>(await request('/api/promotions/featured',200)).featured;
    assert.deepEqual(await getFeatured(),[]);
    const transferTime=new Date(Date.now()+7*3600000).toISOString().slice(0,16);
    await post(ownerOrder+'/payment',200,owner,{reference:'XFER-TEST-01234',transferTime});
    await request(ownerOrder+'/qr',409,{cookie:owner});
    await post(adminOrder,409,admin,{action:'verify_payment',reference:'XFER-TEST-01234',amount:'129',bankChecked:true});
    await post(adminOrder,400,admin,{action:'verify_payment',reference:'XFER-TEST-01234',amount:'129.50'});
    await post(adminOrder,200,admin,{action:'verify_payment',reference:'XFER-TEST-01234',amount:'129.50',bankChecked:true});
    assert.deepEqual(await getFeatured(),[]);
    const {receipt}=await request(ownerOrder+'/receipt',200,{cookie:owner});
    assert.match(receipt.number,/^GA-[A-F0-9]{32}$/);
    assert.equal(receipt.amount,'129.50');
    assert.equal((await request(adminOrder+'/receipt',200,{cookie:admin})).receipt.number,receipt.number);
    assert.equal((await request(adminBase+'?scope=paid&q=XFER-TEST',200,{cookie:admin})).pagination.total,1);
    await request(ownerOrder+'/receipt',404,{cookie:other});
    const {order:active}=await post(adminOrder,200,admin,{action:'approve_ad',headline:'Approved title',message:'Approved copy'});
    assert.equal(Date.parse(active.endsAt)-Date.parse(active.startsAt),7*86400000);
    const [ad]=await getFeatured();
    assert.deepEqual(Object.keys(ad).sort(),['headline','id','image','message','placeId']);
    assert.equal(ad.headline,'Approved title');
    assert.equal(ad.placeId,placeId);
    await post('/api/admin/businesses/'+ownerId+'/decision',200,admin,{status:'suspended'});
    assert.deepEqual(await getFeatured(),[]);
    await post('/api/admin/businesses/'+ownerId+'/decision',200,admin,{status:'approved'});
    assert.equal((await getFeatured()).length,1);
    await post(adminOrder,200,admin,{action:'reject_ad',note:'Campaign closed for refund'});
    assert.deepEqual(await getFeatured(),[]);
    const refund={action:'refund',reference:'REFUND-00123',amount:'129.50',bankChecked:true};
    await post(adminOrder,409,admin,{...refund,amount:'129'});
    await post(adminOrder,200,admin,refund);
    const reversed=(await request(ownerOrder+'/receipt',200,{cookie:owner})).receipt;
    assert.equal(reversed.number,receipt.number);
    assert.equal(reversed.paymentState,'refunded');
    assert.ok(reversed.refundAt);
  }finally{
    await stop(run);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

// Tommy 2026-11-06: SME shop pages (backend/shop-pages.js). First version needs admin approval; later edits go live.
test('SME shop pages: first version approved by admin, later edits publish directly, safety checks',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'unfold-shop-'));let run;
 try{
  run=await launch(dir);const base=run.base;const admin=await adminSetup(run);
  const alice=await user(base,'shop1@example.com'),bob=await user(base,'shop2@example.com');
  await verified(base,alice,run,'shop1@example.com');await verified(base,bob,run,'shop2@example.com');
  const aId=await registerBusiness(base,alice,'Baan Coffee'),bId=await registerBusiness(base,bob,'Other Shop');
  for(const id of [aId,bId]){const d=await req(base,'/api/admin/businesses/'+id+'/decision',{method:'POST',cookie:admin,body:{status:'approved'}});assert.equal(d.status,200)}
  const cover=await upload(base,alice),bobPhoto=await upload(base,bob);
  let r=await req(base,'/api/business/submissions',{method:'POST',cookie:alice,body:{action:'create',payload:{...validPlace('Baan Coffee'),photo:cover}}});assert.equal(r.status,201);
  const sub=r.data.submission.id;
  r=await req(base,`/api/business/submissions/${sub}/submit`,{method:'POST',cookie:alice});assert.equal(r.status,200);
  r=await req(base,`/api/admin/business-submissions/${sub}/decision`,{method:'POST',cookie:admin,body:{status:'approved'}});assert.equal(r.status,200);
  const slug=r.data.submission.placeId;
  const event=await req(base,'/api/analytics/event',{method:'POST',body:{placeSlug:slug,eventType:'direction'}});
  assert.equal(event.status,200);
  const dashboard=await req(base,'/api/business/dashboard?status=approved',{cookie:alice});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.data));
  assert.equal(dashboard.data.metrics.direction,1);
  assert.equal(dashboard.data.submissions[0].id,sub);
  assert.equal(dashboard.data.notices.unseenSubmissions,1);
  const seen=await req(base,'/api/business/dashboard/seen',{method:'POST',cookie:alice,body:{through:dashboard.data.notices.through}});
  assert.equal(seen.status,200);
  const readDashboard=await req(base,'/api/business/dashboard',{cookie:alice});
  assert.equal(readDashboard.data.notices.unseenSubmissions,0);
  const otherDashboard=await req(base,'/api/business/dashboard',{cookie:bob});
  assert.deepEqual(otherDashboard.data.metrics,{});
  assert.deepEqual(otherDashboard.data.submissions,[]);
  // A booking request becomes confirmed only if the branch has remaining capacity.
  const c=await user(base,'traveller@example.com');
  await verified(base,c,run,'traveller@example.com');
  const manage='/api/bookings/manage/'+slug;
  const future=new Date(Date.now()+2*86400000+7*3600000).toISOString().slice(0,16);
  const slot=await req(base,manage+'/slot',{method:'POST',cookie:alice,body:{title:'Coffee tasting',startsAt:future,capacity:2}});
  assert.equal(slot.status,201,JSON.stringify(slot.data));
  const liveSlots=await req(base,'/api/bookings/slots?place='+slug);
  assert.equal(liveSlots.data.slots[0].available,2);
  const grant=await req(base,manage+'/staff',{method:'POST',cookie:alice,body:{email:'shop2@example.com',role:'staff'}});
  assert.equal(grant.status,200);
  const delegated=await req(base,manage,{cookie:bob});
  assert.equal(delegated.data.role,'staff');
  const forbidden=await req(base,manage+'/slot',{method:'POST',cookie:bob,body:{title:'Another slot',startsAt:future,capacity:2}});
  assert.equal(forbidden.status,403);
  const first=await req(base,'/api/bookings',{method:'POST',cookie:c,body:{slotId:slot.data.id,guests:2}});
  const second=await req(base,'/api/bookings',{method:'POST',cookie:bob,body:{slotId:slot.data.id,guests:1}});
  assert.equal(first.status,201);assert.equal(second.status,201);
  const approval=id=>req(base,manage+'/decision',{method:'POST',cookie:bob,body:{id,status:'confirmed'}});
  assert.equal((await approval(first.data.booking.id)).status,200);
  assert.equal((await approval(second.data.booking.id)).status,409);
  assert.equal((await req(base,'/api/bookings/'+first.data.booking.id+'/cancel',{method:'POST',cookie:c})).status,200);
  assert.equal((await approval(second.data.booking.id)).status,200);
  assert.equal((await req(base,'/api/bookings',{cookie:bob})).data.requests[0].status,'confirmed');
  assert.equal((await req(base,manage+'/staff',{method:'POST',cookie:alice,body:{email:'shop2@example.com',role:'remove'}})).status,200);
  assert.equal((await req(base,manage,{cookie:bob})).status,404);



  // Owner list gives a starter draft built from the place
  r=await req(base,'/api/business/shop-pages',{cookie:alice});assert.equal(r.status,200);assert.equal(r.data.pages.length,1);
  assert.equal(r.data.pages[0].page.status,'new');assert.equal(r.data.pages[0].page.content.sections[0].type,'hero');
  r=await req(base,'/api/business/shop-pages',{cookie:bob});assert.equal(r.data.pages.length,0);

  const gallery=[upload(base,alice),upload(base,alice)];const pics=await Promise.all(gallery);
  const hiddenPhoto=await upload(base,alice);
  const content=(title,extra={})=>({template:'market',color:'sunset',sections:[
    {type:'hero',title,subtitle:'Slow coffee in the old town',image:cover},
    {type:'story',heading:'Our story',text:'Family roastery since 2019.\n\nBeans from Doi Chang.'},
    {type:'menu',heading:'Menu',items:[{name:'Latte',price:65,description:'Hot or iced'},{name:'Banana cake',price:'45'}]},
    {type:'gallery',images:pics},
    {type:'gallery',visible:false,images:[hiddenPhoto]},
    {type:'hours',lines:[{days:'Mon–Fri',time:'08:00–17:00'}]},
    {type:'contact',phone:'+66 81 234 5678',line:'baancoffee',facebook:'https://www.facebook.com/baancoffee'}],...extra});

  // Safety: no HTML injection survives, only our upload paths, https-only, Google links only from Google
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('x',{sections:[{type:'hero',title:'ok',image:'https://evil.example/a.jpg'}]})}});assert.equal(r.status,400);
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('x',{sections:[{type:'contact',website:'javascript:alert(1)'}]})}});assert.equal(r.status,400);
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('x',{sections:[{type:'contact',facebook:'https://evil.example/x'}]})}});assert.equal(r.status,400);
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('x',{google:{url:'https://evil.example/maps'}})}});assert.equal(r.status,400);
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('x',{sections:[{type:'script'}]})}});assert.equal(r.status,400);
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:bob,body:{content:content('Stolen')}});assert.equal(r.status,403,'other owner cannot edit');
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('Baan Coffee',{sections:[{type:'hero',title:'t',image:bobPhoto}]})}});assert.equal(r.status,403,'cannot use another business photo');
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('<img src=x onerror=alert(1)>Baan')}});assert.equal(r.status,200);
  assert.equal(r.data.page.content.sections[0].title,'<img src=x onerror=alert(1)>Baan','text stored as text; renderer escapes it');
  assert.equal(r.data.page.content.sections.find(s=>s.type==='contact').line,'@baancoffee');

  // Nothing public yet; owner preview works; others cannot preview
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,404);
  r=await req(base,`/api/shop-pages/${slug}?draft=1`,{cookie:alice});assert.equal(r.status,200);assert.equal(r.data.page.content.template,'market');
  r=await req(base,`/api/shop-pages/${slug}?draft=1`,{cookie:bob});assert.equal(r.status,403);
  r=await req(base,`/api/shop-pages/${slug}?draft=1`);assert.equal(r.status,403);
  assert.equal((await fetch(base+pics[0])).status,404,'gallery photo private before approval');

  // First version → pending → admin approves
  r=await req(base,`/api/business/shop-pages/${slug}/submit`,{method:'POST',cookie:alice});assert.equal(r.status,200);assert.equal(r.data.published,false);assert.equal(r.data.page.status,'pending');
  r=await req(base,`/api/business/shop-pages/${slug}/submit`,{method:'POST',cookie:alice});assert.equal(r.status,409);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,404,'pending first version is not public');
  r=await req(base,'/api/admin/shop-pages?status=pending',{cookie:alice});assert.equal(r.status,401);
  r=await req(base,'/api/admin/shop-pages?status=pending',{cookie:admin});assert.equal(r.status,200);assert.equal(r.data.pages.length,1);assert.equal(r.data.pages[0].businessName,'Baan Coffee');
  r=await req(base,`/api/admin/shop-pages/${slug}`,{cookie:admin});assert.equal(r.status,200);assert.equal(r.data.live,null);
  r=await req(base,`/api/admin/shop-pages/${slug}/decision`,{method:'POST',cookie:admin,body:{status:'rejected'}});assert.equal(r.status,400,'reject needs a note');
  const decisionPath='/api/admin/businesses/'+aId+'/decision';
  const businessState=async status=>{
    const update=await req(base,decisionPath,{method:'POST',cookie:admin,body:{status,note:'Team account review'}});
    assert.equal(update.status,200);
  };
  await businessState('suspended');
  assert.equal((await req(base,'/api/bookings/slots?place='+slug)).status,404);
  r=await req(base,`/api/admin/shop-pages/${slug}/decision`,{method:'POST',cookie:admin,body:{status:'approved'}});
  assert.equal(r.status,409,'Pending shop page approval pauses while the business is suspended');
  r=await req(base,'/api/admin/shop-pages?status=pending&q=Baan',{cookie:admin});
  assert.equal(r.data.pages[0].businessStatus,'suspended');
  assert.equal(r.data.pages[0].status,'pending','Existing pending work remains in the queue');
  await businessState('approved');
  r=await req(base,`/api/admin/shop-pages/${slug}/decision`,{method:'POST',cookie:admin,body:{status:'approved'}});assert.equal(r.status,200);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,200);assert.equal(r.data.page.content.color,'sunset');assert.equal(r.data.googleUrl,'','no Google button for an SME without a Google listing');
  assert.equal((await fetch(base+pics[0])).status,200,'gallery photo public after approval');
  const publicPlace=await req(base,'/api/places/'+slug);assert.equal(publicPlace.status,200);
  assert.deepEqual(publicPlace.data.place.openingHours['1'],[['08:00','17:00']]);
  assert.equal((await fetch(base+hiddenPhoto)).status,404,'hidden gallery photos stay private');
  assert.ok(r.data.page.content.sections.every(s=>s.visible),'hidden sections are absent from the public page');
  assert.equal(r.data.page.note,undefined,'internal review notes are withheld');
  r=await req(base,'/api/shop-pages');assert.deepEqual(r.data.pages.map(p=>p.id),[slug]);
  await businessState('suspended');
  r=await req(base,'/api/shop-pages');assert.equal(r.data.pages.length,0);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,404);
  assert.equal((await fetch(base+pics[0])).status,404,'Suspended shop page photos are private again');
  r=await req(base,'/api/places/'+slug);
  assert.equal(r.status,200,'The map listing remains usable for existing trips');
  assert.notDeepEqual(r.data.place.openingHours['1'],[['08:00','17:00']],'The planner ignores private shop hours');
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('Paused edit')}});
  assert.equal(r.status,403,'A suspended business cannot edit its shop page');
  r=await req(base,'/api/admin/shop-pages?status=approved',{cookie:admin});
  assert.equal(r.data.pages[0].visibleLive,false);
  assert.equal(r.data.pages[0].hasPublished,true,'Published content is retained privately');
  await businessState('approved');
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,200,'The saved publication returns after restoration');
  assert.equal((await fetch(base+pics[0])).status,200);

  assert.equal((await fetch(base+'/shop/'+slug)).status,200);
  for(const f of ['/shop-render.js','/shop-render.css','/shop.js'])assert.equal((await fetch(base+f)).status,200,f);

  // Later edits publish directly (no admin), including linking Google
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('Baan Coffee v2',{google:{url:'https://maps.app.goo.gl/AbCdEf123'}})}});assert.equal(r.status,200);
  assert.equal(r.data.page.status,'approved');assert.equal(r.data.page.hasChanges,true);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.data.page.content.sections[0].title,'<img src=x onerror=alert(1)>Baan','saved but unpublished edits stay hidden');
  r=await req(base,`/api/business/shop-pages/${slug}/submit`,{method:'POST',cookie:alice});assert.equal(r.status,200);assert.equal(r.data.published,true);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.data.page.content.sections[0].title,'Baan Coffee v2');assert.equal(r.data.googleUrl,'https://maps.app.goo.gl/AbCdEf123');
  r=await req(base,'/api/admin/shop-pages?status=pending',{cookie:admin});assert.equal(r.data.pages.length,0,'edits did not wait for admin');

  // Admin can hide; owner fix → back to admin
  r=await req(base,`/api/admin/shop-pages/${slug}/unpublish`,{method:'POST',cookie:admin,body:{note:'Wrong phone number'}});assert.equal(r.status,200);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,404);
  r=await req(base,`/api/business/shop-pages/${slug}/submit`,{method:'POST',cookie:alice});assert.equal(r.data.published,false);assert.equal(r.data.page.status,'pending');
  r=await req(base,`/api/admin/shop-pages/${slug}/decision`,{method:'POST',cookie:admin,body:{status:'approved',note:'Fixed'}});assert.equal(r.status,200);
  r=await req(base,`/api/shop-pages/${slug}`);assert.equal(r.status,200);

  // Google Place ID linked on a page goes onto the place (used by the app's Google button)
  r=await req(base,`/api/business/shop-pages/${slug}`,{method:'PUT',cookie:alice,body:{content:content('Baan Coffee v3',{google:{placeId:'ChIJN1t_tDeuEmsRUsoyG83frY4'}})}});assert.equal(r.status,200);
  r=await req(base,`/api/business/shop-pages/${slug}/submit`,{method:'POST',cookie:alice});assert.equal(r.data.published,true);
  r=await req(base,'/api/places');assert.equal(r.data.places.find(p=>p.id===slug).googlePlaceId,'ChIJN1t_tDeuEmsRUsoyG83frY4');
  r=await req(base,`/api/shop-pages/${slug}`);assert.match(r.data.googleUrl,/query_place_id=ChIJN1t_tDeuEmsRUsoyG83frY4/);
 }finally{await stop(run);fs.rmSync(dir,{recursive:true,force:true})}
});

test('booking notices, branch cancellation, capacity and expiry stay consistent across accounts',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-booking-lifecycle-'));
  let run;
  try{
    run=await launch(dir);
    const base=run.base,admin=await adminSetup(run);
    const emails=['booking-owner@example.com','first-guest@example.com','second-guest@example.com','crew@example.com'];
    const cookies=[];
    for(const email of emails){
      const cookie=await user(base,email);
      await verified(base,cookie,run,email);
      cookies.push(cookie);
    }
    const [owner,first,second,crew]=cookies;
    const business=await registerBusiness(base,owner,'Booking workshop');
    assert.equal((await req(base,'/api/admin/businesses/'+business+'/decision',{method:'POST',cookie:admin,body:{status:'approved'}})).status,200);
    const photo=await upload(base,owner);
    const created=await req(base,'/api/business/submissions',{method:'POST',cookie:owner,body:{action:'create',payload:{...validPlace('Booking workshop'),photo}}});
    assert.equal(created.status,201);
    const submission=created.data.submission.id;
    assert.equal((await req(base,'/api/business/submissions/'+submission+'/submit',{method:'POST',cookie:owner})).status,200);
    const decision=await req(base,'/api/admin/business-submissions/'+submission+'/decision',{method:'POST',cookie:admin,body:{status:'approved'}});
    assert.equal(decision.status,200);
    const slug=decision.data.submission.placeId,manage='/api/bookings/manage/'+slug;
    const call=(route,cookie,body)=>req(base,route,{method:body===undefined?'GET':'POST',cookie,body});
    const makeSlot=async(title,capacity)=>{
      const startsAt=new Date(Date.now()+2*86400000+7*3600000).toISOString().slice(0,16);
      const result=await call(manage+'/slot',owner,{title,startsAt,capacity});
      assert.equal(result.status,201,JSON.stringify(result.data));
      return result.data.id;
    };
    const book=async(slotId,cookie)=>{
      const result=await call('/api/bookings',cookie,{slotId,guests:1});
      assert.equal(result.status,201,JSON.stringify(result.data));
      return result.data.booking.id;
    };
    const box=async(cookie)=>{const result=await call('/api/bookings/notices',cookie);assert.equal(result.status,200);return result.data;};
    const find=async(cookie,id)=>(await call('/api/bookings',cookie)).data.requests.find(item=>item.id===id);
    const decide=(id,status,reason)=>call(manage+'/decision',owner,{id,status,reason});
    const seats=async slotId=>(await call('/api/bookings/slots?place='+slug)).data.slots.find(slot=>slot.id===slotId)?.available;

    assert.equal((await call('/api/bookings/notices')).status,401);
    const slot=await makeSlot('One chair',1);
    const a=await book(slot,first);
    const initial=await box(owner);
    assert.equal(initial.unread,1);
    assert.equal(initial.notices[0].kind,'requested');
    assert.equal((await box(second)).unread,0);
    assert.equal((await call('/api/bookings/notices/read',second,{id:initial.notices[0].id})).status,200);
    assert.equal((await box(owner)).unread,1);
    assert.equal((await call(manage+'/staff',owner,{email:emails[3],role:'staff'})).status,200);
    assert.equal((await box(crew)).unread,1);
    const b=await book(slot,second);
    assert.equal((await call('/api/bookings/notices/read',owner,{through:initial.through})).status,200);
    assert.equal((await box(owner)).unread,1);
    assert.equal((await box(crew)).unread,2);
    assert.equal((await call(manage+'/staff',owner,{email:emails[3],role:'remove'})).status,200);
    assert.equal((await box(crew)).unread,0);

    assert.equal((await decide(a,'confirmed')).status,200);
    assert.equal(await seats(slot),0);
    assert.equal((await decide(b,'confirmed')).status,409);
    assert.deepEqual((await box(first)).notices.map(n=>n.kind),['confirmed']);
    assert.equal((await box(second)).unread,0);
    assert.equal((await decide(a,'cancelled','  ')).status,400);
    assert.equal((await decide(a,'cancelled','Guide called in sick')).status,200);
    assert.equal(await seats(slot),1);
    assert.equal((await find(first,a)).reason,'Guide called in sick');
    assert.equal((await box(first)).notices.find(n=>n.kind==='branch_cancelled').reason,'Guide called in sick');
    assert.equal((await decide(a,'cancelled','Duplicate')).status,409);
    assert.equal((await decide(b,'confirmed')).status,200);
    assert.equal((await call('/api/bookings/'+b+'/cancel',second,{})).status,200);
    assert.equal(await seats(slot),1);
    assert.ok((await box(owner)).notices.some(n=>n.kind==='guest_cancelled'));

    const past=await makeSlot('Expiry check',2),expiring=await book(past,first);
    const db=new DatabaseSync(path.join(dir,'unfold.sqlite'));
    try{
      db.prepare('UPDATE booking_slots SET starts_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z',past);
    }finally{db.close();}
    assert.equal((await find(first,expiring)).status,'expired');
    assert.equal((await call(manage,owner)).data.requests.find(item=>item.id===expiring).status,'expired');
    assert.equal((await decide(expiring,'confirmed')).status,409);
    assert.equal((await box(first)).notices.filter(n=>n.kind==='expired').length,1);
    assert.equal((await box(first)).notices.filter(n=>n.kind==='expired').length,1);

    const declinedSlot=await makeSlot('Declined check',1),declined=await book(declinedSlot,second);
    assert.equal((await decide(declined,'declined','No guide available')).status,200);
    assert.equal((await find(second,declined)).status,'declined');
    assert.equal((await box(second)).notices.find(n=>n.kind==='declined').reason,'No guide available');

    const round=await makeSlot('Round cancellation',3);
    const x=await book(round,first),y=await book(round,second);
    assert.equal((await decide(x,'confirmed')).status,200);
    assert.equal((await call(manage+'/close',owner,{id:round})).status,200);
    assert.equal((await find(second,y)).status,'pending');
    assert.equal((await find(first,x)).status,'confirmed');
    const reason='Workshop room flooded';
    const roundResult=await call(manage+'/cancel-round',owner,{id:round,reason});
    assert.equal(roundResult.status,200);
    assert.equal(roundResult.data.cancelledRequests,2);
    assert.equal((await find(first,x)).status,'cancelled');
    assert.equal((await find(second,y)).status,'cancelled');
    assert.equal((await box(first)).notices.find(n=>n.kind==='round_cancelled').reason,reason);
    assert.equal((await box(second)).notices.find(n=>n.kind==='round_cancelled').reason,reason);
    assert.equal(await seats(round),undefined);
    assert.equal((await call(manage+'/cancel-round',owner,{id:round,reason})).status,409);
    assert.equal((await box(second)).notices.filter(n=>n.kind==='round_cancelled').length,1);

    const pendingReads=await box(first);
    await stop(run);
    run=await launch(dir);
    const saved=await req(run.base,'/api/bookings/notices',{cookie:first});
    assert.equal(saved.status,200);
    assert.equal(saved.data.unread,pendingReads.unread);
  }finally{
    await stop(run);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
