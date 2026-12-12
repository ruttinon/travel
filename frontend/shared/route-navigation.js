const METRES_PER_DEGREE = 111195;
const toRadians = Math.PI/180;
const REROUTE_INTERVAL = 12000;
const pointsMatch = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
  Math.abs(p.lat) <= 85 && Math.abs(p.lon) <= 180;

function offset(from,to) {
  const longitude = ((to.lon-from.lon+540)%360)-180;
  return {
    x:longitude*METRES_PER_DEGREE*Math.cos(from.lat*toRadians),
    y:(to.lat-from.lat)*METRES_PER_DEGREE
  };
}

export function distanceBetween(a,b) {
  const {x,y} = offset(a,b);
  return Math.hypot(x,y);
}

function routePoint([lat,lon]) {
  return {lat,lon};
}

// Restrict route matching to the part of the route that the traveller can have reached.
export function routePosition(path,position,min=0,max=Infinity) {
  let best = null;
  for (const segment of path) {
    const {from,to,start,length} = segment;
    if (start+length < min || start > max) continue;
    const direction = offset(from,to);
    const target = offset(from,position);
    const projected = (direction.x*target.x+direction.y*target.y)/(length*length);
    const fraction = Math.max(0,(min-start)/length,Math.min(1,(max-start)/length,projected));
    const distance = Math.hypot(target.x-fraction*direction.x,target.y-fraction*direction.y);
    if (!best || distance < best.distance) best = {distance,along:start+fraction*length};
  }
  return best;
}

export function prepareGuidance(response) {
  const steps = response?.legs?.[0]?.steps;
  if (response?.source !== 'road' || !steps?.length || response.line?.length < 2) return null;
  const points = (response.line || []).map(routePoint);
  if (!points.every(pointsMatch) || points.length < 2) return null;
  const path = [];
  let total = 0;
  for (let i=1;i<points.length;i++) {
    const from = points[i-1], to = points[i];
    const length = distanceBetween(from,to);
    if (length > 0) {
      path.push({from,to,start:total,length});
      total += length;
    }
  }
  if (!path.length) return null;
  let last = 0;
  const maneuvers = [];
  for (const step of steps) {
    if (step.type === 'depart' || !Array.isArray(step.location)) continue;
    const point = routePoint(step.location);
    if (!pointsMatch(point)) continue;
    const match = step.type === 'arrive' ? {along:total} : routePosition(path,point,last);
    if (!match) continue;
    last = match.along;
    maneuvers.push({...step,along:last});
  }
  if (maneuvers.at(-1)?.type !== 'arrive') maneuvers.push({type:'arrive',along:total});
  return {path,total,maneuvers};
}

export function nextManeuver(guidance,progress) {
  const index = guidance.maneuvers.findIndex(step=>step.type==='arrive' || step.along+9>=progress);
  const step = guidance.maneuvers[index];
  return {step,index,distance:Math.max(0,step.along-progress)};
}

export function startGuidance({stops,mode,request,onPosition,onRoute,onUpdate,onEnd}) {
  const geolocation = navigator.geolocation;
  let active = true;
  let watchId;
  let wakeLock = null;
  let requestingWakeLock = false;
  let pending = null;
  let requestedAt = -Infinity;
  let latest = null;
  let legIndex = 0;
  let guidance = null;
  let progress = 0;
  let lastMatchAt = 0;
  let offRouteCount = 0;
  let routeVersion = 0;

  function report(code,extra) {
    onUpdate({code,legIndex,stop:stops[legIndex],routeVersion,...extra});
  }

  async function keepScreenOn() {
    if (!active || document.hidden || requestingWakeLock || (wakeLock && !wakeLock.released) || !navigator.wakeLock) return;
    requestingWakeLock = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!active) await lock.release();
      else wakeLock = lock;
    } catch {
      // Live directions still run when the device declines a screen lock.
    } finally {
      requestingWakeLock = false;
    }
  }

  function stop(reason) {
    if (!active) return;
    active = false;
    if (watchId !== undefined) geolocation?.clearWatch(watchId);
    pending?.abort();
    wakeLock?.release().catch(()=>{});
    document.removeEventListener('visibilitychange',keepScreenOn);
    window.removeEventListener('pagehide',pageHide);
    window.removeEventListener('storage',checkPreference);
    onEnd(reason);
  }

  function pageHide() {
    stop('stopped');
  }

  function checkPreference() {
    if (!window.GoAroundPreferences.enabled('location')) stop('denied');
  }

  async function requestLeg(fix,rerouting) {
    const controller = new AbortController();
    pending = controller;
    requestedAt = Date.now();
    report(rerouting?'rerouting':'routing');
    try {
      const result = await request([fix,stops[legIndex]],mode,{steps:true,signal:controller.signal});
      if (!active) return;
      const prepared = prepareGuidance(result);
      pending = null;
      if (!prepared) {
        report('routeUnavailable');
        return;
      }
      guidance = prepared;
      progress = 0;
      lastMatchAt = fix.timestamp;
      offRouteCount = 0;
      routeVersion++;
      onRoute(result);
      follow(latest);
    } catch {
      if (!active) return;
      pending = null;
      report('routeUnavailable');
    }
  }

  function advance(fix) {
    onUpdate({code:'stopReached',legIndex,stop:stops[legIndex],routeVersion});
    legIndex++;
    if (legIndex >= stops.length) {
      stop('arrived');
      return;
    }
    guidance = null;
    progress = 0;
    requestedAt = -Infinity;
    follow(fix);
  }

  function follow(fix) {
    if (!fix || pending) return;
    const destination = stops[legIndex];
    const arrivalRadius = mode==='walking'?18:32;
    if (fix.accuracy<=55 && distanceBetween(fix,destination)<=arrivalRadius) {
      advance(fix);
      return;
    }
    if (!guidance) {
      if (Date.now()-requestedAt>=REROUTE_INTERVAL) requestLeg(fix,false);
      return;
    }
    const farthest = progress+160+Math.max(0,fix.timestamp-lastMatchAt)/1000*45;
    const match = routePosition(guidance.path,fix,Math.max(0,progress-45),farthest);
    const tolerance = Math.max(mode==='walking'?32:48,fix.accuracy*1.6);
    if (!match || match.distance>tolerance) {
      offRouteCount++;
      if (offRouteCount>=2 && Date.now()-requestedAt>=REROUTE_INTERVAL) requestLeg(fix,true);
      else report('offRoute');
      return;
    }
    offRouteCount = 0;
    progress = Math.max(progress,match.along);
    lastMatchAt = fix.timestamp;
    // Routing can snap the end of a leg to a road beside a venue.
    if (fix.accuracy<=55 && match.distance<=arrivalRadius &&
        guidance.total-progress<=arrivalRadius && distanceBetween(fix,destination)<=75) {
      advance(fix);
      return;
    }
    report('guiding',{...nextManeuver(guidance,progress),remaining:Math.max(0,guidance.total-progress)});
  }

  function receive({coords,timestamp}) {
    if (!active) return;
    checkPreference();
    if (!active) return;
    const fix = {lat:coords.latitude,lon:coords.longitude,accuracy:coords.accuracy,timestamp};
    if (!pointsMatch(fix) || !Number.isFinite(fix.accuracy) || fix.accuracy>70) {
      if (!pending) report('weak');
      return;
    }
    if (latest && fix.timestamp<latest.timestamp) return;
    latest = fix;
    onPosition(fix);
    follow(fix);
  }

  const controller = {stop};
  if (!geolocation || mode==='transit' || !window.GoAroundPreferences.enabled('location')) {
    queueMicrotask(()=>stop(mode==='transit'?'transit':'denied'));
    return controller;
  }
  report('locating');
  document.addEventListener('visibilitychange',keepScreenOn);
  window.addEventListener('pagehide',pageHide);
  window.addEventListener('storage',checkPreference);
  keepScreenOn();
  try {
    watchId = geolocation.watchPosition(receive,error=>{
      if (!active) return;
      if (error.code===1) stop('denied');
      else if (!pending) report('weak');
    },{enableHighAccuracy:true,maximumAge:3000,timeout:15000});
  } catch {
    queueMicrotask(()=>stop('denied'));
  }
  return controller;
}
