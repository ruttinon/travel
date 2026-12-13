import {startGuidance} from '/route-navigation.js';

const text = (th, en) => document.documentElement.lang === 'en' ? en : th;
const modes = {
  driving:text('รถยนต์','Car'), taxi:text('แท็กซี่','Taxi'),
  walking:text('เดินเท้า','Walking'), transit:text('ขนส่งสาธารณะ','Public transport')
};
let assets;
let dialog;

function maneuverLabel(step) {
  const direction = {
    left:text('เลี้ยวซ้าย','Turn left'),
    right:text('เลี้ยวขวา','Turn right'),
    'slight left':text('เบี่ยงซ้าย','Bear left'),
    'slight right':text('เบี่ยงขวา','Bear right'),
    'sharp left':text('หักซ้าย','Turn sharply left'),
    'sharp right':text('หักขวา','Turn sharply right'),
    uturn:text('กลับรถ','Make a U-turn'),
    straight:text('ตรงไป','Continue straight')
  }[step.modifier];
  const action = {
    arrive:text('ถึงจุดแวะ','Arrive at the stop'),
    merge:direction || text('เข้ารวมทาง','Merge'),
    'on ramp':direction || text('เข้าทางขึ้น','Take the ramp'),
    'off ramp':direction || text('ออกทางแยก','Take the exit'),
    'exit roundabout':text('ออกจากวงเวียน','Exit the roundabout'),
    'exit rotary':text('ออกจากวงเวียน','Exit the roundabout')
  }[step.type] || direction || text('ไปตามเส้นทาง','Follow the route');
  if (['roundabout','rotary','roundabout turn'].includes(step.type)) {
    const exit = step.exit ? text(' ใช้ทางออกที่ ',' take exit ') + step.exit : '';
    return text('เข้าวงเวียน','Enter the roundabout') + exit;
  }
  return action + (step.road && step.type!=='arrive' ? ' · ' + step.road : '');
}

function distanceLabel(metres) {
  return metres>=1000 ? (metres/1000).toFixed(1)+text(' กม.',' km') :
    Math.round(metres/5)*5+text(' เมตร',' m');
}

function loadAssets() {
  assets ||= Promise.all([
    window.UnfoldTripEngine || import('/trip-engine.js'),
    window.TravalMapPicker || import('/map-picker.js'),
    window.GoAroundPreferences || import('/travel-preferences.js'),
    new Promise((resolve,reject) => {
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = '/route-map.css';
      style.onload = resolve;
      style.onerror = reject;
      document.head.append(style);
    })
  ]).then(() => window.TravalRoute || import('/road-route.js'));
  return assets;
}

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (className) node.className = className;
  return node;
}

function button(label, action, className = 'route-map-button') {
  const node = element('button',label,className);
  node.type = 'button';
  node.addEventListener('click',action);
  return node;
}

function routeSections(stops) {
  const sections = [];
  // The routing API accepts 25 points. Repeat the boundary stop to keep every leg.
  for (let i=0;i<stops.length-1;i+=24) sections.push(stops.slice(i,i+25));
  return sections;
}

function showRoute(container, route, onClose) {
  const {stops,pinOnly} = route;
  let mode = route.mode;
  let origin = null;
  let segments = [];
  let run = 0;
  let live = null;
  let voice = false;
  let announcement = '';
  let voicePrompt = '';
  let disposed = false;
  const title = element('h1',stops.length === 1 && stops[0].name ? stops[0].name : text('เส้นทางบน GoAround','Route on GoAround'));
  title.id = 'goaround-route-title';
  const header = element('header','','route-map-header');
  const brand = element('a','GoAround','route-map-brand');
  brand.href = '/#map';
  header.append(brand,title);
  if (onClose) {
    const close = button(text('ปิดแผนที่','Close map'),onClose);
    close.autofocus = true;
    header.append(close);
  }
  const map = element('div','','route-map-canvas');
  const guidancePanel = element('section','','route-guidance');
  const instruction = element('p','','route-guidance-instruction');
  const nextStop = element('p','','route-guidance-stop');
  const guideActions = element('div','','route-guidance-actions');
  guidancePanel.hidden = true;
  instruction.setAttribute('role','status');
  guidancePanel.append(instruction,nextStop,guideActions);
  const panel = element('aside','','route-map-panel');
  const status = element('p','','route-map-status');
  status.setAttribute('role','status');
  const overlay = element('div','','route-map-overlay');
  overlay.setAttribute('aria-hidden','true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const markers = element('div','','route-map-markers');
  overlay.append(svg,markers);
  const layout = element('div','','route-map-layout');
  layout.append(map,panel);
  container.append(header,guidancePanel,layout);
  const {toPx,toLatLon} = window.TravalMapPicker;
  const stopName = (stop,index) => stop.name || text('จุดแวะ ','Stop ') + (index+1);

  function draw({left,top,zoom}) {
    const xy = (lat,lon) => {
      const p = toPx(lat,lon,zoom);
      return [Math.round(p.x-left),Math.round(p.y-top)];
    };
    svg.replaceChildren(...segments.map(segment => {
      const line = document.createElementNS(svg.namespaceURI,'polyline');
      line.setAttribute('points',segment.line.map(([lat,lon])=>xy(lat,lon).join(',')).join(' '));
      if (segment.source !== 'road') line.classList.add('route-map-estimate');
      return line;
    }));
    const pins = (origin ? [origin,...stops] : stops).map((stop,index) => {
      const atOrigin = stop === origin;
      const order = origin ? index-1 : index;
      const pin = element('span',atOrigin ? '' : String(order+1),atOrigin ? 'route-map-pin route-map-origin' : 'route-map-pin');
      pin.title = atOrigin ? text('ตำแหน่งของคุณ','Your location') : stopName(stop,order);
      const [x,y] = xy(stop.lat,stop.lon);
      pin.style.left = x+'px';
      pin.style.top = y+'px';
      return pin;
    });
    markers.replaceChildren(...pins);
  }

  const picker = window.TravalMapPicker.attach(map,{
    lat:stops[0].lat,lon:stops[0].lon,search:false,readOnly:true,overlay,onDraw:draw
  });
  const zoomButtons = map.querySelectorAll('.tmp-zoom');
  zoomButtons[0].ariaLabel = text('ซูมเข้า','Zoom in');
  zoomButtons[1].ariaLabel = text('ซูมออก','Zoom out');

  function fit() {
    const points = [origin,...stops].filter(Boolean).map(p=>toPx(p.lat,p.lon,0));
    for (const segment of segments) {
      for (const [lat,lon] of segment.line) points.push(toPx(lat,lon,0));
    }
    const xs = points.map(p=>p.x);
    const ys = points.map(p=>p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const center = toLatLon((minX+maxX)/2,(minY+maxY)/2,0);
    const zoom = Math.floor(Math.log2(Math.min(
      Math.max(1,map.clientWidth-76)/Math.max(1e-8,maxX-minX),
      Math.max(1,map.clientHeight-76)/Math.max(1e-8,maxY-minY)
    )));
    picker.set(center.lat,center.lon,Math.min(15,zoom));
  }

  function updateRoute() {
    if (live) return;
    const currentRun = ++run;
    const points = origin ? [origin,...stops] : stops;
    segments = [];
    fit();
    if (points.length < 2) {
      status.textContent = '';
      return;
    }
    status.textContent = text('กำลังคำนวณเส้นทาง…','Calculating route…');
    Promise.all(routeSections(points).map(part => window.TravalRoute.route(part,mode))).then(results => {
      if (currentRun !== run || live || !container.isConnected) return;
      segments = results.filter(Boolean);
      const total = field => segments.reduce((sum,segment)=>sum+segment[field],0);
      const estimates = segments.some(segment=>segment.source!=='road');
      status.textContent = [
        total('distanceKm').toFixed(1) + text(' กม.',' km'),
        Math.round(total('travelMinutes')) + text(' นาที',' min'),
        estimates ? text('เส้นประเป็นระยะโดยประมาณ','Dashed line is estimated') : text('เส้นทางตามถนน','Road route')
      ].join(' · ');
      const view = picker.get();
      picker.set(view.lat,view.lon,view.zoom);
    });
  }

  function speak(words) {
    if (!voice || !words) return;
    const utterance = new window.SpeechSynthesisUtterance(words);
    utterance.lang = text('th-TH','en-US');
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }

  const guidanceMessages = {
    locating:text('กำลังหาตำแหน่ง GPS…','Waiting for GPS…'),
    routing:text('กำลังคำนวณเส้นทางไปจุดแวะ…','Calculating the route to your stop…'),
    rerouting:text('กำลังคำนวณเส้นทางใหม่…','Recalculating your route…'),
    routeUnavailable:text('โหลดคำสั่งนำทางไม่ได้ ระบบจะลองใหม่เมื่อได้ตำแหน่งถัดไป','Turn directions are unavailable. Retrying with the next GPS update.'),
    weak:text('สัญญาณ GPS ยังไม่แม่นพอ','Waiting for a more accurate GPS signal'),
    offRoute:text('ตำแหน่งอยู่นอกเส้นทาง','You are off the planned route'),
    denied:text('เปิดสิทธิ์ตำแหน่งเพื่อเริ่มนำทาง','Enable location permission to start navigation'),
    transit:text('โหมดขนส่งสาธารณะแสดงเส้นทางโดยประมาณ','Public transport mode shows an estimated route'),
    arrived:text('ถึงจุดหมายแล้ว','You have arrived'),
    stopped:text('หยุดนำทางแล้ว','Navigation stopped')
  };

  function showInstruction(words) {
    if (instruction.textContent!==words) instruction.textContent = words;
  }

  function renderGuidance(update) {
    const {code,step,stop,legIndex,routeVersion,index,distance,remaining} = update;
    const destination = stopName(stop,legIndex);
    nextStop.textContent = (legIndex+1) + '/' + stops.length + ' · ' + destination +
      (step ? ' · ' + text('เหลือ ','Remaining ') + distanceLabel(remaining) : '');
    voicePrompt = '';
    if (code === 'stopReached') {
      voicePrompt = text('ถึง ','Arriving at ') + destination;
      showInstruction(voicePrompt);
      if (legIndex+1<stops.length) speak(voicePrompt);
    } else if (code === 'guiding') {
      const action = maneuverLabel(step);
      const lead = distance>8 ? text('อีก ','In ') + distanceLabel(distance) + ' · ' : '';
      voicePrompt = lead + action;
      showInstruction(voicePrompt);
      const stage = distance<=18 ? 'now' : distance<=(mode==='walking'?75:220)?'soon':'';
      const key = [legIndex,routeVersion,index,stage].join(':');
      if (stage && key!==announcement) {
        announcement = key;
        speak(voicePrompt);
      }
    } else {
      showInstruction(guidanceMessages[code] || '');
    }
  }

  let liveButton;
  const mute = button(text('เปิดเสียง','Turn voice on'),()=>{
    voice = !voice;
    mute.textContent = voice ? text('ปิดเสียง','Mute voice') : text('เปิดเสียง','Turn voice on');
    mute.setAttribute('aria-pressed',String(voice));
    if (voice) speak(voicePrompt || text('เปิดเสียงนำทางแล้ว','Voice guidance on'));
    else speechSynthesis.cancel();
  });
  mute.setAttribute('aria-pressed','false');
  mute.hidden = true;
  guideActions.append(mute);
  function endGuidance(reason) {
    live = null;
    if (voice) speechSynthesis.cancel();
    if (disposed) return;
    liveButton.textContent = text('เริ่มนำทางสด','Start live navigation');
    select.disabled = false;
    status.hidden = false;
    mute.hidden = true;
    location.hidden = false;
    nextStop.textContent = '';
    if (reason==='arrived') speak(guidanceMessages.arrived);
    voice = false;
    mute.textContent = text('เปิดเสียง','Turn voice on');
    mute.setAttribute('aria-pressed','false');
    showInstruction(guidanceMessages[reason] || '');
    origin = null;
    location.textContent = startLabel;
    updateRoute();
  }

  function beginGuidance() {
    if (live) {
      live.stop('stopped');
      return;
    }
    guidancePanel.hidden = false;
    if (mode === 'transit') {
      showInstruction(guidanceMessages.transit);
      return;
    }
    ++run;
    origin = null;
    segments = [];
    voicePrompt = '';
    announcement = '';
    select.disabled = true;
    status.hidden = true;
    location.hidden = true;
    mute.hidden = !(window.speechSynthesis && window.SpeechSynthesisUtterance);
    liveButton.textContent = text('หยุดนำทาง','Stop navigation');
    let firstFix = true;
    live = startGuidance({
      mode,stops,request:window.TravalRoute.route,onUpdate:renderGuidance,onEnd:endGuidance,
      onPosition(fix) {
        origin = fix;
        picker.set(fix.lat,fix.lon,firstFix?16:picker.get().zoom);
        firstFix = false;
      },
      onRoute(result) {
        segments = [result];
        const view = picker.get();
        picker.set(view.lat,view.lon,view.zoom);
      }
    });
  }

  const controls = element('div','','route-map-actions');
  const fitButton = button(pinOnly?text('ดูหมุด','Center pin'):text('ดูทั้งเส้นทาง','Fit route'),fit);
  controls.append(fitButton);
  const select = element('select');
  for (const [value,label] of Object.entries(modes)) select.add(new Option(label,value));
  select.value = mode;
  select.setAttribute('aria-label',text('วิธีเดินทาง','Travel mode'));
  select.addEventListener('change',()=>{
    mode=select.value;
    guidancePanel.hidden = true;
    updateRoute();
  });
  const startLabel = text('เริ่มจากตำแหน่งฉัน','Start from my location');
  const location = button(startLabel,()=>{
      if (origin) {
        origin = null;
        location.textContent = startLabel;
        updateRoute();
        return;
      }
      if (!window.GoAroundPreferences.enabled('location') || !navigator.geolocation) {
        status.textContent = text('เปิดการเข้าถึงตำแหน่งเพื่อเริ่มจากจุดที่คุณอยู่','Enable location access to route from your position');
        return;
      }
      location.disabled = true;
      navigator.geolocation.getCurrentPosition(({coords})=>{
        if (!container.isConnected) return;
        location.disabled = false;
        if (live || !window.GoAroundPreferences.enabled('location')) return;
        origin = {lat:coords.latitude,lon:coords.longitude};
        location.textContent = text('ลบจุดเริ่มต้นของฉัน','Remove my starting point');
        updateRoute();
      },()=>{
        if (!container.isConnected) return;
        location.disabled = false;
        status.textContent = text('อ่านตำแหน่งไม่ได้ ลองตรวจสิทธิ์ตำแหน่งแล้วกดอีกครั้ง','Location unavailable. Check permissions and try again');
      },{timeout:8000,maximumAge:30000});
  });
  liveButton = button(text('เริ่มนำทางสด','Start live navigation'),beginGuidance,'route-map-button route-map-primary');
  controls.append(select,location,liveButton);
  const list = element('ol','','route-map-stops');
  for (const [index,stop] of stops.entries()) {
    const item = element('li');
    const pick = button(stopName(stop,index),()=>picker.set(stop.lat,stop.lon,16),'route-map-stop');
    pick.prepend(element('span',String(index+1),'route-map-number'));
    item.append(pick);
    list.append(item);
  }
  panel.append(controls,status,list);
  updateRoute();
  return () => {
    disposed = true;
    live?.stop();
    run++;
    picker.disconnect();
  };
}

export async function openRoute(route) {
  await loadAssets();
  if (dialog?.open) dialog.close();
  const view = element('dialog','','goaround-route-overlay');
  view.setAttribute('aria-labelledby','goaround-route-title');
  document.body.append(view);
  view.showModal();
  dialog = view;
  const cleanup = showRoute(view,route,()=>view.close());
  view.addEventListener('close',()=>{cleanup();view.remove();},{once:true});
  view.querySelector('button[autofocus]')?.focus();
}

const standalone = document.getElementById('goaround-route-page');
if (standalone) {
  let cleanUp;
  let revision = 0;
  async function renderStandalone() {
    const current = ++revision;
    cleanUp?.();
    cleanUp = null;
    const route = window.TravalLinks.parseRoute(location.hash);
    const status = element('p',text('กำลังโหลดแผนที่…','Loading map…'));
    status.setAttribute('role','status');
    const back = element('a',text('เปิดแผนที่ GoAround','Open GoAround map'));
    back.href = '/#map';
    standalone.replaceChildren(status,back);
    if (!route) {
      status.textContent = text('ลิงก์แผนที่ไม่ถูกต้อง','Invalid map link');
      return;
    }
    try {
      await loadAssets();
      if (current!==revision) return;
      standalone.replaceChildren();
      cleanUp = showRoute(standalone,route);
    } catch {
      if (current===revision) {
        status.textContent = text('โหลดแผนที่ไม่สำเร็จ','Could not load map');
        standalone.replaceChildren(status,back);
      }
    }
  }
  window.addEventListener('hashchange',renderStandalone);
  renderStandalone();
}
