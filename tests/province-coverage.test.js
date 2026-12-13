'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const osm = require('../backend/osm-places.js');

test('each province has real map points and generates a province-scoped plan that can be saved', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goaround-provinces-'));
  const root = path.join(__dirname, '..');
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await done;
    }
    osm.close();
    fs.rmSync(dir, {recursive:true, force:true, maxRetries:5, retryDelay:100});
  });

  const imported = osm.importFile(dir, path.join(root, 'scripts/osm/thailand-places.ndjson.gz'));
  child = spawn(process.execPath, [path.join(root, 'server.js')], {
    env: {...process.env, PORT:'0', UNFOLD_DATA_DIR:dir, UNFOLD_NO_BROWSER:'1',
      UNFOLD_SEED_CHIANG_MAI:'0', UNFOLD_STAGING:'0'},
    stdio: ['ignore','pipe','pipe']
  });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(output)), 12000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/\[READY\][^\n]+(http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(output)); });
  });
  async function request(url, {method='GET', body, cookie, status=200} = {}) {
    const headers = cookie ? {Cookie:cookie} : {};
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + url, {method, headers, body:body ? JSON.stringify(body) : undefined});
    assert.equal(r.status,status,await r.clone().text());
    return {data:await r.json(), cookie:r.headers.get('set-cookie')?.split(';')[0]};
  }

  const {data:{provinces}} = await request('/api/map/provinces');
  assert.equal(provinces.length,77);
  assert.ok(provinces.find(p => p.id==='TH-10'));
  assert.equal(provinces.reduce((sum,p)=>sum+p.count,0),imported.count);
  let pattani;
  for (const p of provinces) {
    const {data:{plan}} = await request('/api/ai/advisor', {
      method:'POST', body:{destination:p.id, days:1, travelMode:'driving'}
    });
    const places = plan.dailyItinerary.flatMap(day=>day.places);
    assert.ok(places.length > 0,p.th);
    assert.ok(places.every(s=>s.province===p.id&&s.source==='osm'),p.th);
    const stop = places[0];
    const query = new URLSearchParams({lat:stop.lat,lon:stop.lon,radiusKm:'1',category:stop.category});
    const {data:nearby} = await request('/api/places/nearby?'+query+'&includeOsm=1');
    assert.ok(nearby.places.some(place=>place.id===stop.id),p.th);
    assert.ok(nearby.places.every(place=>place.source==='osm'&&place.category===stop.category&&place.distanceKm<=1));

    if (p.id==='TH-94') pattani = plan;
  }
  const p = provinces.find(p=>p.id==='TH-94');
  const area = [p.west-0.01,p.south-0.01,p.east+0.01,p.north+0.01].join(',');
  const {data:{places}} = await request('/api/map/places?province=TH-94&bbox='+area);
  assert.ok(places.length>0);
  assert.ok(places.every(place=>place.province==='TH-94'));
  const first = places[0];
  const {data:{place:shared}} = await request('/api/map/places/'+first.id);
  assert.equal(shared.id,first.id);
  assert.equal(shared.province,'TH-94');
  const point = new URLSearchParams({lat:first.lat,lon:first.lon,radiusKm:'1'});
  assert.equal((await request('/api/places/nearby?'+point)).data.count,0);
  assert.equal((await request('/api/places/nearby?'+point+'&includeOsm=1&maxPrice=500')).data.count,0);
  assert.equal((await request('/api/places/nearby?'+point+'&includeOsm=1&localOnly=1')).data.count,0);


  const {cookie} = await request('/api/auth/register',{method:'POST',status:201,
    body:{name:'Test traveler',email:'provinces-test@example.com',password:'testing-2026'}});
  const {data:{itinerary}} = await request('/api/me/itineraries',{method:'POST',cookie,status:201,
    body:{title:'Pattani trip',days:1,hoursPerDay:7,currency:'THB',travelMode:'driving',groups:pattani.groups}});
  const {data:{itinerary:opened}} = await request('/api/me/itineraries/'+itinerary.id,{cookie});
  assert.deepEqual(opened.groups,pattani.groups);
  assert.equal(opened.osmPlaces.length,pattani.groups.flat().length);
  assert.ok(opened.osmPlaces.every(place=>place.province==='TH-94'));
});
