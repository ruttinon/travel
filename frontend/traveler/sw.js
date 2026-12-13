const CACHE='goaround-v3.0-thailand-7';
const ASSETS=['./','./index.html','./app.js','./styles.css','./manifest.webmanifest','./assets/icon-192.png','./assets/hero-forest.webp','./assets/terraced-fields.webp','./assets/misty-cabin.webp',
  // Tommy: shared travel tools, so the app still opens offline
  './trip-engine.js','./map-gestures.js','./road-route.js','./travel-cost.js','./maps-links.js','./place-links.js','./google-login.js','./travel-preferences.js','./province-directory.js',
  './route.html','./route-map.js','./route-navigation.js','./route-map.css','./map-picker.js'];
self.addEventListener('install', event=>{event.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));self.skipWaiting()});
self.addEventListener('activate', event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))));self.clients.claim()});
self.addEventListener('fetch', event=>{
 const req=event.request,u=new URL(req.url);
 if(req.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/')||u.pathname.startsWith('/admin')||u.pathname.startsWith('/uploads/')||u.pathname.startsWith('/review-media/')||u.pathname.startsWith('/safety-media/'))return;
 if(req.mode==='navigate'||/\.(?:js|css|html|webmanifest)$/.test(u.pathname)){
   // Tommy: offline, '/?x#trip' and other addresses of the app page fall back to the cached app ('./')
   event.respondWith(fetch(req).catch(()=>caches.match(req,{ignoreSearch:true}).then(hit=>hit||(req.mode==='navigate'&&(u.pathname==='/'||u.pathname==='/index.html')?caches.match('./'):undefined))));return;
 }
 event.respondWith(caches.match(req).then(hit=>hit||fetch(req).then(res=>{if(res.ok&&/\.(?:webp|png|jpg|svg)$/.test(u.pathname)){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy))}return res})));
});
