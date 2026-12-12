'use strict';
// Tommy: tests for the shared travel tools (frontend/shared/*) and road routing (backend/routing.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const cost = require('../frontend/shared/travel-cost.js');
const links = require('../frontend/shared/maps-links.js');
const roadRoute = require('../frontend/shared/road-route.js');
const routing = require('../backend/routing.js');

/* ---------- travel-cost.js ---------- */
test('taxi fare follows the Bangkok meter bands', () => {
  assert.equal(cost.taxiFare(0.5), 35);                         // inside the flag fall
  assert.equal(cost.taxiFare(1), 35);
  assert.equal(cost.taxiFare(12, 10), 35 + 9 * 6.5 + 2 * 7 + 30); // 137.5
  assert.equal(cost.taxiFare(25), 35 + 58.5 + 70 + 5 * 8);       // 203.5
  assert.equal(cost.taxiFare(100), 35 + 58.5 + 70 + 160 + 170 + 180 + 20 * 10.5); // all bands
  assert.equal(cost.taxiFare(-1), null);
});

test('taxi range, fuel and whole-trip cost', () => {
  assert.deepEqual(cost.taxiFareRange(12, 20, 1.5), {min: 108, max: 138, currency: 'THB'});
  assert.equal(cost.fuelCost(24, {kmPerLitre: 12, pricePerLitre: 35}), 70);
  const legs = [{distanceKm: 1.5, travelMinutes: 6}, {distanceKm: 0.6, travelMinutes: 3}];
  const trip = cost.tripCost(legs, 'driving', {trafficFactor: 1});
  assert.equal(trip.taxi.min, 38 + 35, 'each leg is its own ride, so the flag fall is charged per leg');
  assert.deepEqual(cost.tripCost(legs, 'walking').taxi, {min: 0, max: 0});
  assert.equal(cost.tripCost(legs, 'transit').taxi, null);
});

/* ---------- maps-links.js ---------- */
const watPho = {id: 'wat-pho', en: 'Wat Pho', locEn: 'Bangkok', lat: 13.7465, lon: 100.493};
const watArun = {id: 'wat-arun', en: 'Wat Arun', locEn: 'Bangkok', lat: 13.7437, lon: 100.4888, googlePlaceId: 'ChIJTEST123'};

test('directions link stays in GoAround and preserves stop order, coordinates and travel mode', () => {
  const url = new URL(links.directionsUrl([watPho, watArun], 'taxi'), 'https://goaround.example');
  assert.equal(url.origin,'https://goaround.example');
  assert.equal(url.pathname,'/route.html');
  assert.deepEqual(links.parseRoute(url.hash), {
    stops:[{lat:13.7465,lon:100.493,name:'Wat Pho'}, {lat:13.7437,lon:100.4888,name:'Wat Arun'}],
    mode:'taxi',pinOnly:false
  });
  assert.ok(!url.hash.includes(watArun.googlePlaceId));
  const many = links.directionsUrl(Array.from({length:30},(_,i)=>({...watPho,lat:13.7+i/1000})),'driving');
  assert.equal(links.parseRoute(many.split('#')[1]).stops.length,30);
});

test('place link opens a GoAround pin and invalid coordinates cannot produce a route', () => {
  const pin = links.placeUrl({...watArun,th:'วัดอรุณ'});
  assert.equal(links.parseRoute(pin.split('#')[1]).pinOnly,true);
  assert.equal(links.parseRoute(pin.split('#')[1]).stops[0].name,'วัดอรุณ');
  assert.equal(links.placeUrl({lat:null,lon:null,googlePlaceId:'old'}),'');
  assert.equal(links.directionsUrl({lat:'',lon:181}),'');
  assert.equal(links.parseRoute('stops=%5B%5B99,0%5D%5D'),null);
  assert.equal(links.parseRoute('stops=invalid'),null);
});

/* ---------- road-route.js (browser client) ---------- */
test('route client returns the road result, and falls back to an estimate when routing fails', async () => {
  const road = {source: 'road', distanceKm: 0.9, travelMinutes: 4, legs: [{distanceKm: 0.9, travelMinutes: 4}], line: [[13.7465, 100.493], [13.7437, 100.4888]]};
  const ok = await roadRoute.route([watPho, watArun], 'driving', {request: async () => ({ok: true, status: 200, json: async () => road})});
  assert.equal(ok.source, 'road');
  const down = await roadRoute.route([watPho, {...watArun, lat: 13.75}], 'driving', {request: async () => { throw new Error('offline'); }});
  assert.equal(down.source, 'estimate');
  assert.equal(down.legs.length, 1);
  assert.ok(down.distanceKm > 0.5 && down.distanceKm < 1.2, 'straight line × detour factor');
  assert.equal(await roadRoute.route([watPho], 'driving'), null, 'one stop is not a route');
});

/* ---------- backend/routing.js ---------- */
const osrmReply = {code: 'Ok', routes: [{distance: 1234, duration: 300,
  legs: [{distance: 1234, duration: 300, steps:[
    {name:'Tha Tian',maneuver:{type:'turn',modifier:'left',location:[100.492,13.745]}},
    {maneuver:{type:'arrive',location:[100.4888,13.7437]}}
  ]}], geometry: {coordinates:[[100.493,13.7465],[100.492,13.745],[100.4888,13.7437]]}}]};

test('routing validates input and maps travel modes', async () => {
  routing._resetForTests();
  assert.throws(() => routing.parsePoints([{lat: 1, lon: 1}]), /at least 2/);
  assert.throws(() => routing.parsePoints([{lat: 1, lon: 1}, {lat: 'x', lon: 2}]), /Point 2/);
  assert.throws(() => routing.parseTravelMode('boat'), /travelMode/);
  const transit = await routing.handleRouteRequest({points: [watPho, watArun], travelMode: 'transit'}, 'a');
  assert.equal(transit.status, 422);
});

test('routing converts OSRM to team field names, tries the next server, and caches', async () => {
  routing._resetForTests();
  const calls = [];
  const fakeFetch = async url => {
    calls.push(url);
    if (calls.length === 1) return {ok: false, status: 502, json: async () => ({})}; // first server down
    return {ok: true, status: 200, json: async () => osrmReply};
  };
  const r = await routing.roadRoute([watPho, watArun], 'taxi', {fetchImpl: fakeFetch});
  assert.deepEqual({source: r.source, distanceKm: r.distanceKm, travelMinutes: r.travelMinutes, travelMode: r.travelMode},
    {source: 'road', distanceKm: 1.23, travelMinutes: 5, travelMode: 'taxi'});
  assert.deepEqual(r.line[0], [13.7465, 100.493], 'line is [lat, lon]');
  assert.equal(calls.length, 2);
  const again = await routing.roadRoute([watPho, watArun], 'driving', {fetchImpl: fakeFetch});
  assert.equal(again.cached, true);
  assert.equal(calls.length, 2, 'second request served from cache');
  const detailed = await routing.handleRouteRequest({points:[watPho,watArun],steps:true},'a',{fetchImpl:fakeFetch});
  assert.equal(detailed.status,200);
  assert.match(calls[2],/overview=full&geometries=geojson&steps=true/);
  assert.deepEqual(detailed.body.legs[0].steps[0],{
    type:'turn',modifier:'left',location:[13.745,100.492],road:'Tha Tian',exit:null
  });
  assert.equal(r.legs[0].steps,undefined);
});

test('navigation matches position to the current leg and advances to the next instruction', async () => {
  const {prepareGuidance,routePosition,nextManeuver} = await import('../frontend/shared/route-navigation.js');
  const guidance = prepareGuidance({
    source:'road',
    line:[[18,99],[18,99.002],[18.002,99.002]],
    legs:[{steps:[
      {type:'depart',location:[18,99]},
      {type:'turn',modifier:'left',location:[18,99.002]},
      {type:'arrive',location:[18.002,99.002]}
    ]}]
  });
  const before = routePosition(guidance.path,{lat:18,lon:99.001});
  assert.ok(before.distance<1 && before.along>100);
  assert.equal(nextManeuver(guidance,before.along).step.modifier,'left');
  const after = routePosition(guidance.path,{lat:18.001,lon:99.002});
  assert.equal(nextManeuver(guidance,after.along).step.type,'arrive');
  const offRoute = routePosition(guidance.path,{lat:18.001,lon:99.001});
  assert.ok(offRoute.distance>100);
  assert.equal(prepareGuidance({source:'estimate'}),null);
});

/* ---------- server: POST /api/routes and the shared files ---------- */
test('server serves the shared tools and answers /api/routes', async t => {
  const fakeOsrm = http.createServer((req, res) => {
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify(osrmReply));
  });
  await new Promise(r => fakeOsrm.listen(0, '127.0.0.1', r));
  const osrmUrl = `http://127.0.0.1:${fakeOsrm.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traval-routes-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: {...process.env, UNFOLD_DATA_DIR: dir, UNFOLD_NO_BROWSER: '1', PORT: '0', TRAVAL_OSRM_CAR: osrmUrl, TRAVAL_OSRM_FOOT: osrmUrl},
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => { proc.kill(); fakeOsrm.close(); if (proc.exitCode === null) await new Promise(r => proc.once('exit', r)); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {} });
  const base = await new Promise((resolve, reject) => {
    let buf = '';
    proc.stdout.on('data', c => { buf += c; const m = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(buf); if (m) resolve(`http://127.0.0.1:${m[1]}`); });
    proc.once('exit', code => reject(new Error('server exited ' + code)));
  });

  for (const file of ['map-gestures.js', 'road-route.js', 'travel-cost.js', 'maps-links.js', 'trip-engine.js',
    'route.html', 'route-map.js', 'route-navigation.js', 'route-map.css']) {
    const res = await fetch(`${base}/${file}`);
    assert.equal(res.status, 200, file);
  }
  const post = body => fetch(`${base}/api/routes`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const ok = await post({points: [watPho, watArun], travelMode: 'walking'});
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.source, 'road');
  assert.equal(data.legs.length, 1);
  assert.equal((await post({points: [watPho]})).status, 400);
});
