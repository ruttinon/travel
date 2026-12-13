'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const schedule = require('../frontend/shared/visit-schedule.js');

test('scheduling uses visit duration, waits for opening and leaves unknown hours unconfirmed', () => {
  const openingHours = schedule.hoursFromLines([
    {days:'จันทร์–ศุกร์',time:'10:00–12:00, 13:00–17:00'},
    {days:'เสาร์–อาทิตย์',time:'ปิด'}
  ]);
  assert.deepEqual(openingHours[1], [['10:00','12:00'],['13:00','17:00']]);
  assert.equal(schedule.dateISO('2026-02-31'),'');
  const stops = [{openingHours,visit:'45 minutes'}, {visit:'1.5 hours'}];
  const results = schedule.scheduleStops(stops, [{travelMinutes:20}], {date:'2026-12-07'});
  assert.deepEqual(results, [
    {arrival:600,duration:45,status:'scheduled'},
    {arrival:665,duration:90,status:'unconfirmed'}
  ]);
  assert.equal(schedule.scheduleStops(stops, [], {date:'2026-12-05'})[0].status,'closed');
  assert.equal(schedule.hoursFromLines([{days:'ติดต่อร้าน',time:'ตามนัด'}]),null);
});

test('Chiang Mai beta publishes three guest guides and respects museum closing days', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'goaround-guide-test-'));
  const child = spawn(process.execPath, [path.join(__dirname,'..','server.js')], {
    env: {...process.env,PORT:'0',UNFOLD_DATA_DIR:dir,UNFOLD_NO_BROWSER:'1',UNFOLD_SEED_CHIANG_MAI:'1',UNFOLD_STAGING:'0'},
    stdio: ['ignore','pipe','pipe']
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit',resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  });
  const base = await new Promise((resolve,reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(output)),10000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/\[READY\][^\n]+(http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(output)); });
  });
  const request = async (url, options) => {
    const response = await fetch(base + url, options);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  assert.equal((await request('/api/health')).published,11);
  const list = await request('/api/guides');
  assert.equal(list.guides.length,3);
  for (const guide of list.guides) {
    assert.equal(guide.durationDays,1);
    assert.equal(guide.province,'TH-50');
    assert.equal(guide.stopNames.length,guide.stops.length);
    assert.ok(guide.stopNames.every(Boolean));
    assert.ok(Number.isFinite(guide.budgetPerPerson) && guide.budgetPerPerson > 0);
  }
  const library = await fetch(base+'/trips?view=mine');
  assert.equal(library.status,200);
  assert.match(await library.text(),/href="\/trips\?view=mine"/);
  assert.equal((await fetch(base+'/api/trip-teams')).status,401);
  const manifest = await request('/manifest.webmanifest');
  assert.ok(manifest.shortcuts.some(item => item.url === './trips?view=mine'));

  const guidePath = '/api/guides/chiang-mai-old-city';
  const closed = (await request(guidePath+'?date=2026-12-07')).guide;
  assert.equal(closed.available,false);
  assert.equal(closed.schedule[1].status,'closed');
  const open = (await request(guidePath+'?date=2026-12-09')).guide;
  assert.equal(open.available,true);
  assert.equal(open.schedule[1].status,'scheduled');
  assert.ok(open.stops.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)));
  assert.ok(!open.stops.some(p => p.id==='cm-guide-history-centre'));
  assert.equal(open.stops[1].priceFrom,20);
  assert.match(open.stops[1].admissionNote,/20–90/);

  const {plan} = await request('/api/ai/advisor',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({destination:'chiang-mai',days:1,startDate:'2026-12-07'})
  });
  assert.equal(plan.startDate,'2026-12-07');
  assert.ok(!plan.groups.flat().includes('cm-guide-city-arts'));
  const copy = await request('/api/ai/advisor',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({destination:'chiang-mai',days:1,startDate:open.date,
      guide:open.id,travelMode:open.mode,mustVisit:open.stops.map(p=>p.id)})
  });
  assert.deepEqual(copy.plan.groups[0],open.stops.map(p=>p.id));
  assert.equal(copy.plan.title,open.th);
  assert.equal(copy.plan.budgetBreakdown.totalEstimated,
    list.guides.find(guide => guide.id === open.id).budgetPerPerson);
  assert.equal((await fetch(base+'/trips/chiang-mai-old-city')).status,200);
});
