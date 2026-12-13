'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..');
const {comparePlans}=require('../backend/trip-team-plans.js');
async function launch(dataDir){return new Promise((resolve,reject)=>{
 const proc=spawn(process.execPath,['server.js'],{cwd:ROOT,env:{...process.env,UNFOLD_DATA_DIR:dataDir,UNFOLD_NO_BROWSER:'1',PORT:'0'},stdio:['ignore','pipe','pipe']});
 let out='',err='';const timer=setTimeout(()=>{proc.kill();reject(new Error('Server timeout: '+out+err))},12000);let done=false;
 proc.stdout.on('data',d=>{out+=d.toString();const u=out.match(/\[READY\] unfold v2\.7\s+(http:\/\/127\.0\.0\.1:\d+)/);if(u&&out.includes('Press Ctrl+C to stop.')&&!done){done=true;clearTimeout(timer);resolve({proc,url:u[1],setup:out.match(/\n\s+([a-f0-9]{18})\n/)?.[1]})}});
 proc.stderr.on('data',d=>err+=d.toString());proc.on('error',reject);proc.on('exit',()=>{if(!done)reject(new Error('Server exit '+out+err))});
})}
async function req(url,route,method='GET',body,cookie){const headers={};if(body!==undefined)headers['content-type']='application/json';if(cookie)headers.Cookie=cookie;const r=await fetch(url+route,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});let data={};try{data=await r.json()}catch{}return{status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0]}}
const place=(name,photo,status='published')=>({en:name,th:'สถานที่ทดลอง',locEn:'Chiang Mai',locTh:'เชียงใหม่',category:'nature',region:'north',lat:18.72,lon:98.98,visit:'2–4h',storyEn:'For integration testing only',storyTh:'ทดสอบ',photo,gallery:[],featured:false,status,priceFrom:120,currency:'THB'});
test('v2.6 trip plans: validation, account isolation, draft visibility, updates and persistence',async()=>{
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'unfold-v26-'));let run;try{
 run=await launch(data);const base=run.url;
 let r=await req(base,'/api/admin/setup','POST',{setupToken:run.setup,password:'test-admin-password-2026'});assert.equal(r.status,201);const admin=r.cookie;
 const image=fs.readFileSync(path.join(ROOT,'assets','terraced-fields.webp'));
 r=await req(base,'/api/admin/uploads','POST',{dataUrl:'data:image/webp;base64,'+image.toString('base64')},admin);assert.equal(r.status,201);const photo=r.data.url;
 r=await req(base,'/api/admin/places','POST',place('Forest Site',photo),admin);assert.equal(r.status,201);const id=r.data.place.id;
 r=await req(base,'/api/admin/places','POST',place('Hidden Draft',photo,'draft'),admin);assert.equal(r.status,201);const draftId=r.data.place.id;
 const register=async(email)=>{const q=await req(base,'/api/auth/register','POST',{name:'Visitor Example',email,password:'a-long-password-2026'});assert.equal(q.status,201);return q.cookie};
 const a=await register('a@trip.example'),b=await register('b@trip.example');
 assert.equal((await req(base,'/api/me/itineraries')).status,401);
 const valid={title:'My mountains',days:2,hoursPerDay:6,currency:'THB',budget:2000,travelMode:'driving',travelers:3,vehicles:2,groups:[[id],[]]};
 valid.budgetBreakdown={transport:350,food:800,accommodation:1200,activities:200};
 for(const bad of [{...valid,days:9},{...valid,groups:[[id],[id]]},{...valid,groups:[[draftId],[]]},{...valid,groups:[['not-found'],[]]},{...valid,budget:-1},{...valid,travelMode:'rocket'}, {...valid,title:''},{...valid,travelers:0},{...valid,travelers:1.5},{...valid,vehicles:4}]){
  r=await req(base,'/api/me/itineraries','POST',bad,a);assert.ok([400,404].includes(r.status),JSON.stringify(bad));
 }
 r=await req(base,'/api/me/itineraries','POST',valid,a);assert.equal(r.status,201,JSON.stringify(r.data));const tripId=r.data.itinerary.id;
 r=await req(base,'/api/me/itineraries','GET',undefined,a);assert.equal(r.data.itineraries.length,1);assert.equal(r.data.itineraries[0].groups[0][0],id);
 r=await req(base,'/api/me/itineraries','GET',undefined,b);assert.deepEqual(r.data.itineraries,[],'other user must see zero');
 r=await req(base,`/api/me/itineraries/${tripId}`,'GET',undefined,b);assert.equal(r.status,404);
 r=await req(base,`/api/me/itineraries/${tripId}`,'PUT',{...valid,title:'attack'},b);assert.equal(r.status,404);
 r=await req(base,`/api/me/itineraries/${tripId}`,'DELETE',undefined,b);assert.equal(r.status,404);
 const revised={...valid,title:'Revised escape',groups:[[],[id]]};
 delete revised.travelers;
 delete revised.vehicles;
 r=await req(base,`/api/me/itineraries/${tripId}`,'PUT',revised,a);assert.equal(r.status,200);assert.equal(r.data.itinerary.title,'Revised escape');

 // The guest view exposes the budget totals only when the owner opts in.
 const sharePath='/api/me/itineraries/'+tripId+'/share';
 const guestPath=link=>'/api/trips/shared/'+link.split('#')[1];
 assert.equal((await req(base,sharePath,'GET',undefined,a)).data.active,false);
 assert.equal((await req(base,sharePath,'POST',{},b)).status,404);
 const firstShare=await req(base,sharePath,'POST',{},a);
 assert.equal(firstShare.status,201,JSON.stringify(firstShare.data));
 const visitor=await req(base,guestPath(firstShare.data.url));
 assert.deepEqual(Object.keys(visitor.data.trip).sort(),['days','hoursPerDay','startDate','title','travelMode']);
 assert.equal(visitor.data.trip.hoursPerDay,6);
 assert.equal(visitor.data.trip.days[1][0].lat,18.72);
 assert.equal(visitor.data.trip.days[1][0].id,id);
 assert.equal((await req(base,'/api/me/account/export')).status,401);
 const otherExport=await req(base,'/api/me/account/export','GET',undefined,b);
 assert.equal(otherExport.status,200,JSON.stringify(otherExport.data));
 assert.deepEqual(otherExport.data.itineraries,[]);
 const account=await req(base,'/api/me/account/export','GET',undefined,a);
 assert.equal(account.status,200,JSON.stringify(account.data));
 assert.equal(account.data.account.email,'a@trip.example');
 assert.equal(account.data.itineraries[0].title,'Revised escape');
 assert.ok(!JSON.stringify(account.data).includes(firstShare.data.url.split('#')[1]));
 const stored=await req(base,`/api/me/itineraries/${tripId}`,'GET',undefined,a);
 assert.equal(stored.data.itinerary.budget,2000);
 assert.equal(stored.data.itinerary.travelers,3);
 assert.equal(stored.data.itinerary.vehicles,2);
 assert.deepEqual(stored.data.itinerary.budgetBreakdown,valid.budgetBreakdown);
 const secondShare=await req(base,sharePath,'POST',{includeBudget:true},a);
 assert.equal(secondShare.status,201);
 assert.equal((await req(base,guestPath(firstShare.data.url))).status,404);
 const link=guestPath(secondShare.data.url);
 assert.equal((await req(base,sharePath,'GET',undefined,a)).data.includeBudget,true);
 assert.deepEqual((await req(base,link)).data.trip.budgetSummary,{target:2000,estimated:2550,remaining:-550,perPerson:850,travelers:3,currency:'THB'});
 r=await req(base,`/api/me/itineraries/${tripId}`,'PUT',{...valid,title:'Revised escape',groups:[[],[id]],budget:0},a);
 assert.equal(r.data.itinerary.budget,0);
 assert.equal((await req(base,link)).data.trip.budgetSummary.remaining,-2550);
 // Publishing changes immediately affect public plan exposure; drafts are never returned.
 r=await req(base,`/api/admin/places/${id}`,'PUT',place('Forest Site',photo,'draft'),admin);assert.equal(r.status,200);
 r=await req(base,`/api/me/itineraries/${tripId}`,'GET',undefined,a);assert.deepEqual(r.data.itinerary.groups,[[],[]]);
 assert.deepEqual((await req(base,link)).data.trip.days,[[],[]]);
 assert.equal((await req(base,sharePath,'DELETE',undefined,a)).status,200);
 assert.equal((await req(base,link)).status,404);
 const finalShare=await req(base,sharePath,'POST',{},a);
 assert.equal(finalShare.status,201);
 assert.ok(!Object.hasOwn((await req(base,guestPath(finalShare.data.url))).data.trip,'budgetSummary'));
 run.proc.kill();await new Promise(done=>run.proc.once('exit',done));run=await launch(data);
 r=await req(run.url,'/api/auth/login','POST',{email:'a@trip.example',password:'a-long-password-2026'});assert.equal(r.status,200);const session=r.cookie;
 r=await req(run.url,'/api/me/itineraries','GET',undefined,session);assert.equal(r.data.itineraries.length,1);assert.equal(r.data.itineraries[0].title,'Revised escape');
 r=await req(run.url,`/api/me/itineraries/${tripId}`,'DELETE',undefined,session);assert.equal(r.status,200);
 r=await req(run.url,'/api/me/itineraries','GET',undefined,session);assert.equal(r.data.itineraries.length,0);
 assert.equal((await req(run.url,guestPath(finalShare.data.url))).status,404);

 }finally{if(run?.proc?.exitCode===null){run.proc.kill();await new Promise(done=>run.proc.once('exit',done))}fs.rmSync(data,{recursive:true,force:true})}
});

test('trip teams: private invites, account-scoped votes, owner approval and member removal',async t=>{
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'goaround-team-'));
 let run;
 t.after(async()=>{
  if(run?.proc.exitCode===null&&run.proc.signalCode===null){
   const exited=new Promise(resolve=>run.proc.once('exit',resolve));
   run.proc.kill();
   await exited;
  }
  fs.rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 run=await launch(data);
 const base=run.url;
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(path.join(data,'unfold.sqlite'));
 const seed=db.prepare(`INSERT INTO places(slug,name_en,name_th,location_en,location_th,category,region,lat,lon,status,created_at,updated_at,price_from)
   VALUES(?,?,?,'Chiang Mai','เชียงใหม่','culture','north',?,98.98,?,?,?,?)`);
 const now=new Date().toISOString();
 for(const [id,lat,state,price] of [['stop-a',18.71,'published',20],['stop-b',18.73,'published',50],['stop-draft',18.75,'draft',30]]){
  seed.run(id,id,id,lat,state,now,now,price);
 }
 const {randomBytes,randomUUID,scryptSync}=require('node:crypto');
 const friendPassword='local-qa-friend-password-2026';
 const friendSalt=randomBytes(16).toString('hex');
 const friendHash=scryptSync(friendPassword,friendSalt,64).toString('hex');
 const seedUser=db.prepare('INSERT INTO users(id,name,email,salt,password_hash,created_at,email_verified) VALUES(?,?,?,?,?,?,1)');
 const friendEmails=Array.from({length:22},(_,i)=>'friend'+i+'@room.example');
 friendEmails.forEach((email,i)=>seedUser.run(randomUUID(),'Friend '+i,email,friendSalt,friendHash,now));
 db.close();
 const register=async name=>{
  const res=await req(base,'/api/auth/register','POST',{name,email:name.toLowerCase()+'@room.example',password:'local-qa-password-2026'});
  assert.equal(res.status,201);
  return {cookie:res.cookie,id:res.data.user.id};
 };
 const owner=await register('Owner'),guest=await register('Guest'),other=await register('Other');
 const tripInput={title:'Weekend with friends',days:2,hoursPerDay:7,currency:'THB',travelMode:'driving',travelers:2,vehicles:1,budget:5000,groups:[['stop-a'],[]]};
 const clientDraftId='e13528df-0745-44e2-b9eb-74d4a9d810ca';
 const saved=await req(base,'/api/me/itineraries','POST',{...tripInput,clientDraftId},owner.cookie);
 assert.equal(saved.status,201);
 const original=saved.data.itinerary;
 const retried=await req(base,'/api/me/itineraries','POST',{...tripInput,clientDraftId},owner.cookie);
 assert.equal(retried.status,200);
 assert.equal(retried.data.itinerary.id,original.id);
 const room='/api/trip-teams/'+original.id;
 const latest=()=>req(base,room,'GET',undefined,owner.cookie).then(r=>r.data.board);
 assert.equal((await req(base,room)).status,401);
 assert.equal((await req(base,room,'GET',undefined,guest.cookie)).status,404);
 assert.deepEqual((await req(base,'/api/trip-teams','GET',undefined,other.cookie)).data.trips,[]);
 const invitation=await req(base,room+'/invite','POST',undefined,owner.cookie);
 assert.equal(invitation.status,201);
 const token=invitation.data.url.split('invite=')[1];
 assert.match(token,/^[A-Za-z0-9_-]{43}$/);
 assert.equal((await req(base,'/api/trip-teams/join','POST',{token})).status,401);
 for(let i=0;i<2;i++){
  assert.deepEqual((await req(base,'/api/trip-teams/join','POST',{token},guest.cookie)).data,{tripId:original.id});
 }
 assert.equal((await latest()).members.length,1);
 assert.equal((await req(base,'/api/trip-teams','GET',undefined,guest.cookie)).data.trips[0].isOwner,false);
 const guestBoard=(await req(base,room,'GET',undefined,guest.cookie)).data.board;
 assert.equal(guestBoard.isOwner,false);
 assert.equal(guestBoard.inviteExpiresAt,null);
 assert.equal(guestBoard.trip.budgetSummary.target,5000);
 assert.ok(!JSON.stringify(guestBoard).includes('@room.example'));
 assert.equal((await req(base,'/api/me/itineraries/'+original.id,'GET',undefined,guest.cookie)).status,404);
 assert.equal((await req(base,room+'/invite','POST',undefined,guest.cookie)).status,403);
 assert.equal((await req(base,room+'/proposal','POST',{placeId:'stop-b'},other.cookie)).status,404);
 assert.equal((await req(base,room+'/proposal','POST',{placeId:'stop-draft'},guest.cookie)).status,404);
 assert.equal((await req(base,room+'/proposal','POST',{placeId:'stop-b'},guest.cookie)).status,200);
 const vote=(actor,wanted)=>req(base,room+'/vote','PUT',{placeId:'stop-b',wanted},actor.cookie);
 assert.equal((await vote(guest,true)).status,200);
 assert.equal((await vote(guest,true)).status,200);
 assert.equal((await vote(owner,true)).status,200);
 assert.equal((await latest()).options[0].votes,2);
 assert.equal((await vote(owner,false)).status,200);
 assert.equal((await latest()).options[0].votes,1);
 const comparison=await req(base,room+'/compare','GET',undefined,guest.cookie);
 assert.equal(comparison.status,200);
 const preview=comparison.data.plans[0];
 assert.equal(preview.added[0].id,'stop-b');
 assert.equal((await req(base,room+'/apply-plan','POST',{key:preview.key,version:preview.version},guest.cookie)).status,403);
 assert.equal((await vote(owner,true)).status,200);
 assert.equal((await req(base,room+'/apply-plan','POST',{key:preview.key,version:preview.version},owner.cookie)).status,409);
 assert.equal((await vote(owner,false)).status,200);
 assert.equal((await req(base,room+'/accept','POST',{placeId:'stop-b',dayIndex:0},guest.cookie)).status,403);
 const accepted=await req(base,room+'/apply-plan','POST',{key:preview.key,version:preview.version},owner.cookie);
 assert.equal(accepted.status,200);
 assert.equal(accepted.data.board.options.length,0);
 assert.equal(accepted.data.board.trip.days.flat().find(p=>p.id==='stop-b').votes,1);
 assert.ok(accepted.data.board.trip.budgetSummary.estimated>1200);
 assert.equal((await req(base,room+'/accept','POST',{placeId:'stop-b',dayIndex:0},owner.cookie)).status,409);
 assert.equal((await req(base,'/api/me/itineraries/'+original.id,'PUT',{...tripInput,expectedUpdatedAt:original.updatedAt},owner.cookie)).status,409);
 for(const email of friendEmails){
  const friend=await req(base,'/api/auth/login','POST',{email,password:friendPassword});
  assert.equal(friend.status,200);
  assert.equal((await req(base,'/api/trip-teams/join','POST',{token},friend.cookie)).status,200);
 }
 assert.equal((await latest()).members.length,23);
 assert.equal((await req(base,room+'/members/'+guest.id,'DELETE',undefined,owner.cookie)).status,200);
 assert.equal((await req(base,room,'GET',undefined,guest.cookie)).status,404);
 assert.equal((await vote(guest,true)).status,404);
 assert.equal((await req(base,'/api/trip-teams/join','POST',{token},guest.cookie)).status,404);
 assert.equal((await latest()).trip.days.flat().find(p=>p.id==='stop-b').votes,0);
});

test('vote plans respect opening hours and compare popular stops with shorter detours',()=>{
 const point=(id,lat,votes=0,openingHours)=>({id,en:id,lat,lon:98.98,votes,visitMinutes:30,openingHours});
 const plans=comparePlans({
  days:[[point('start',18.790),point('end',18.797)]],
  options:[point('near-a',18.791,2),point('near-b',18.793,2),point('near-c',18.795,3),
    point('far',18.860,9),point('closed',18.794,20,{6:[]})],
  travelMode:'driving',startDate:'2026-12-12',hoursPerDay:7,travelers:3,vehicles:1,currency:'THB',budget:4000
 });
 assert.ok(plans[0].added.some(p=>p.id==='far'));
 assert.ok(!plans[1].added.some(p=>p.id==='far'));
 assert.ok(plans[1].distanceKm<plans[0].distanceKm);
 assert.ok(plans.every(p=>!p.added.some(stop=>stop.id==='closed')));
 assert.ok(plans.every(p=>p.groups[0].includes('start')&&p.groups[0].includes('end')&&p.budgetSummary.perPerson>0));
});
