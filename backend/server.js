'use strict';
// unfold v2.7 — Functional readiness, audit trails, validated backups and cross-role integration checks.
// Requires Node.js 22.16+ / 24+. No npm install or third-party dependencies.
const http = require('node:http');
const deployment = require('./deployment.js');
const adminRoles = require('./admin-roles.js');
const {readAdminPage,readAdminRows} = require('./admin-pagination.js');
const {createAdminMfa} = require('./admin-mfa.js');
const {createSupportCases} = require('./support-cases.js');
const {createReservations} = require('./reservations.js');
const {createPromotions} = require('./promotions.js');
const {createTripTeams} = require('./trip-teams.js');
const {withMediaLock} = require('../media-lock.js');
const rolePreview = require('./role-preview.js');
const previewEnabled = process.env.UNFOLD_PREVIEW_ROLES==='1';
if(previewEnabled&&(deployment.publicMode||!process.env.UNFOLD_DATA_DIR))throw new Error('Role preview requires a separate local data directory');
const visitSchedule = require('../frontend/shared/visit-schedule.js');
const chiangMai = require('./chiang-mai-guides.json');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const routing = require('./routing.js'); // Tommy: road routing (POST /api/routes)
const TravalCost = require('../frontend/shared/travel-cost.js'); // Tommy: the one taxi/fuel formula (same file the pages use)
const TravalRoute = require('../frontend/shared/road-route.js'); // Tommy: straight-line road estimate when no road route is available
const { makeShopPages } = require('./shop-pages.js'); // Tommy: SME shop pages (/shop/<place id>)
const osmPlaces = require('./osm-places.js'); // Tommy: OpenStreetMap places for the map (GET /api/map/*)
const googleAuth = require('./google-auth.js');
const facebookAuth = require('./facebook-auth.js').createFacebookAuth({
  publicUrl:deployment.publicUrl,previewEnabled
});

function allowsFacebookAuth(req){
  return facebookAuth.enabled&&(deployment.publicMode||
    (canViewPreview(req)&&req.headers.host?.toLowerCase()===facebookAuth.localHost));
}

function localSignIn(req){
  const port=server.address()?.port;
  const host=`localhost:${port}`;
  if (!canViewPreview(req)||!port||req.headers.host!==`127.0.0.1:${port}`) return undefined;
  const facebookEnabled=facebookAuth.enabled&&facebookAuth.localHost===host;
  if (googleAuth.clientId()||facebookEnabled) return {origin:`http://${host}`,facebookEnabled};
}

function allowsDemoAuth(req){
  return !deployment.publicMode && process.env.TRAVAL_ENABLE_DEMO_AUTH==='1' && googleAuth.isLocalRequest(req);
}

const ROOT = path.resolve(__dirname, '..');
// Public URLs stay flat (/admin.html, /app.js). Files live under frontend/ by role.
// See docs/00-อ่านก่อน.md for which folder owns each part of the Traval spec.
const PAGE_FILES={
  'index.html':'frontend/traveler/index.html',
  'app.js':'frontend/traveler/app.js',
  'styles.css':'frontend/traveler/styles.css',
  'sw.js':'frontend/traveler/sw.js',
  'manifest.webmanifest':'frontend/traveler/manifest.webmanifest',
  'admin.html':'frontend/admin/admin.html',
  'admin.js':'frontend/admin/admin.js',
  'admin.css':'frontend/admin/admin.css',
  'admin-v26.css':'frontend/admin/admin-v26.css',
  'audit.html':'frontend/admin/audit.html',
  'audit.js':'frontend/admin/audit.js',
  'audit.css':'frontend/admin/audit.css',
  'moderation.html':'frontend/admin/moderation.html',
  'moderation.js':'frontend/admin/moderation.js',
  'moderation.css':'frontend/admin/moderation.css',
  'review-v26.css':'frontend/admin/review-v26.css',
  'business.html':'frontend/business/business.html',
  'promotions.html':'frontend/business/promotions.html',
  'promotions.js':'frontend/business/promotions.js',
  'business.js':'frontend/business/business.js',
  'business.css':'frontend/business/business.css',
  'business-v26.css':'frontend/business/business-v26.css',
  'business-admin.html':'frontend/business/business-admin.html',
  'business-admin.js':'frontend/business/business-admin.js',
  'business-admin.css':'frontend/business/business-admin.css',
  'planner.html':'frontend/planner/planner.html',
  'trips':'frontend/planner/guides.html',
  'trip-guides.js':'frontend/planner/guides.js',
  'trip-guides.css':'frontend/planner/guides.css',
  'visit-schedule.js':'frontend/shared/visit-schedule.js',
  'province-directory.js':'frontend/shared/province-directory.js',
  'travel-preferences.js':'frontend/shared/travel-preferences.js',
  'privacy.html':'frontend/auth/privacy.html',
  'terms.html':'frontend/auth/privacy.html',
  'planner.js':'frontend/planner/planner.js',
  'planner.css':'frontend/planner/planner.css',
  'planner-legacy.html':'frontend/planner/planner-legacy.html',
  'planner-showcase.html':'frontend/planner/planner.html',
  'admin-showcase.html':'frontend/admin/admin.html',
  'business-showcase.html':'frontend/business/business.html',
  'admin-legacy.html':'frontend/admin/admin-legacy.html',
  'business-legacy.html':'frontend/business/business-legacy.html',
  'trip-engine.js':'frontend/planner/trip-engine.js',
  // Tommy: shared travel tools used by several pages
  'map-gestures.js':'frontend/shared/map-gestures.js',
  'road-route.js':'frontend/shared/road-route.js',
  'travel-cost.js':'frontend/shared/travel-cost.js',
  'maps-links.js':'frontend/shared/maps-links.js',
  'route.html':'frontend/traveler/route.html',
  'route-map.js':'frontend/shared/route-map.js',
  'route-navigation.js':'frontend/shared/route-navigation.js',
  'route-map.css':'frontend/shared/route-map.css',
  'place-links.js':'frontend/shared/place-links.js',
  'google-login.js':'frontend/shared/google-login.js',
  'map-picker.js':'frontend/shared/map-picker.js', // Tommy: location picker for business/admin forms
  'site-ux.css':'frontend/shared/site-ux.css', // Tommy: shared UX fixes for auth/planner/business pages
  'shop-render.js':'frontend/shared/shop-render.js', // Tommy: draws an SME shop page (public page + editor preview)
  'shop-render.css':'frontend/shared/shop-render.css',
  'shop.js':'frontend/shop/shop.js',
  'shop-editor.js':'frontend/business/shop-editor.js', // Tommy: Business portal shop page editor
  'shop-editor.css':'frontend/business/shop-editor.css',
  'admin-shop-pages.js':'frontend/admin/admin-shop-pages.js',
  'admin-places.js':'frontend/admin/admin-places.js',
  'admin-places.css':'frontend/admin/admin-places.css',
  'admin-pagination.css':'frontend/admin/admin-pagination.css',
  'admin-pagination.js':'frontend/admin/admin-pagination.js',
  'admin-team.js':'frontend/admin/admin-team.js',
  'preview.html':'frontend/auth/preview.html',
  'role-preview.js':'frontend/auth/role-preview.js', // Tommy: admin approvals for SME shop pages
  'auth/login.html':'frontend/auth/login.html',
  'auth/register.html':'frontend/auth/register.html',
  'auth/profile.html':'frontend/auth/profile.html',
  'auth/forgot-password.html':'frontend/auth/forgot-password.html',
  'auth/register-style.css':'frontend/auth/register-style.css',
  'login.html':'frontend/auth/login.html',
  'register.html':'frontend/auth/register.html',
  'register-style.css':'frontend/auth/register-style.css',
  'profile.html':'frontend/auth/profile.html',
  'admin-security.html':'frontend/admin/admin-security.html',
  'admin-security.js':'frontend/admin/admin-security.js',
  'support.html':'frontend/auth/support.html',
  'support.js':'frontend/auth/support.js',
  'booking.html':'frontend/shop/booking.html',
  'booking.js':'frontend/shop/booking.js',
  'shared-trip.html':'frontend/planner/shared-trip.html',
  'shared-trip.js':'frontend/planner/shared-trip.js',
  'trip-team.html':'frontend/planner/trip-team.html',
  'trip-team.js':'frontend/planner/trip-team.js',
  'trip-team.css':'frontend/planner/trip-team.css',
  'forgot-password.js':'frontend/auth/forgot-password.js',
  'forgot-password.html':'frontend/auth/forgot-password.html'
};
const DATA = path.resolve(process.env.UNFOLD_DATA_DIR || (fs.existsSync(path.join(ROOT,'data')) ? path.join(ROOT,'data') : (process.platform==='win32'&&process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA,'unfold-travel','data') : path.join(ROOT,'data'))));
const UPLOADS = path.join(DATA, 'uploads');
const REVIEW_UPLOADS = path.join(DATA,'review-media');
const SAFETY_UPLOADS = path.join(DATA,'safety-media');
fs.mkdirSync(UPLOADS, { recursive: true });
fs.mkdirSync(REVIEW_UPLOADS, { recursive: true });
fs.mkdirSync(SAFETY_UPLOADS, { recursive: true });
// Prevent running two server processes against the same local SQLite data directory.
const SERVER_PID_FILE=path.join(DATA,'server.pid');
function pidAlive(pid){
 if(!Number.isInteger(pid)||pid<1)return false;
 try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}
}
function lockDataDirectory(){
 try{fs.writeFileSync(SERVER_PID_FILE,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx'});}
 catch(error){
  if(error.code!=='EEXIST')throw error;
  let pid;try{pid=JSON.parse(fs.readFileSync(SERVER_PID_FILE,'utf8')).pid}catch{throw new Error('Existing server.pid is unreadable; inspect the data directory before starting');}
  if(pidAlive(pid))throw new Error('Another unfold server appears to be running with this database (PID '+pid+'). Close it first.');
  fs.rmSync(SERVER_PID_FILE);fs.writeFileSync(SERVER_PID_FILE,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx'});
 }
}
lockDataDirectory();
process.on('exit',()=>{try{const entry=JSON.parse(fs.readFileSync(SERVER_PID_FILE,'utf8'));if(entry.pid===process.pid)fs.unlinkSync(SERVER_PID_FILE)}catch{}});
const db = new DatabaseSync(path.join(DATA, 'unfold.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_team (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('editor','business','moderator')),
    salt TEXT NOT NULL, password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active'
      CHECK(status IN ('active','suspended')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS places (
    slug TEXT PRIMARY KEY, name_en TEXT NOT NULL, name_th TEXT NOT NULL DEFAULT '',
    location_en TEXT NOT NULL, location_th TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL, region TEXT NOT NULL, lat REAL, lon REAL,
    visit TEXT NOT NULL DEFAULT '', description_en TEXT NOT NULL DEFAULT '',
    description_th TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '',
    gallery_json TEXT NOT NULL DEFAULT '[]', featured INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS places_status_updated ON places(status, featured, updated_at);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS user_sessions_user ON user_sessions(user_id);
  CREATE TABLE IF NOT EXISTS user_collections (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    place_slug TEXT NOT NULL REFERENCES places(slug) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('saved','trip')),
    position INTEGER NOT NULL,
    PRIMARY KEY (user_id,place_slug,kind)
  );
  CREATE TABLE IF NOT EXISTS review_media (
    filename TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    place_slug TEXT NOT NULL REFERENCES places(slug) ON DELETE CASCADE,
    stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
    text TEXT NOT NULL, photo TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')) DEFAULT 'pending',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, moderated_at TEXT,
    UNIQUE(user_id,place_slug)
  );
  CREATE INDEX IF NOT EXISTS reviews_place_status ON reviews(place_slug,status,updated_at);
  CREATE TABLE IF NOT EXISTS account_tokens (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')),
    expires_at INTEGER NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS account_tokens_lookup ON account_tokens(user_id,purpose);
`);
// Additive migrations keep all existing v2.1/v2.2 content and accounts.
function addColumn(table,column,definition){
  const names=db.prepare(`PRAGMA table_info(${table})`).all().map(r=>r.name);
  if(names.includes(column))return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}
addColumn('sessions','member_id','TEXT REFERENCES admin_team(id) ON DELETE CASCADE');
db.exec('CREATE INDEX IF NOT EXISTS sessions_member ON sessions(member_id)');
addColumn('users','email_verified','INTEGER NOT NULL DEFAULT 1'); // legacy accounts keep their prior permissions
addColumn('places','price_from','REAL');
addColumn('places','price_currency',"TEXT NOT NULL DEFAULT 'THB'");
addColumn('places','is_sme','INTEGER NOT NULL DEFAULT 0');
addColumn('places','sme_type',"TEXT NOT NULL DEFAULT ''");
addColumn('places','spotlight_badge',"TEXT NOT NULL DEFAULT ''");
addColumn('places','local_story_th',"TEXT NOT NULL DEFAULT ''");
addColumn('places','local_story_en',"TEXT NOT NULL DEFAULT ''");
addColumn('places','contact_phone',"TEXT NOT NULL DEFAULT ''");
addColumn('places','contact_website',"TEXT NOT NULL DEFAULT ''");
addColumn('places','contact_line',"TEXT NOT NULL DEFAULT ''");
addColumn('places','opening_hours_json',"TEXT NOT NULL DEFAULT '{}'");
const addedProvinceColumn=addColumn('places','province_code',"TEXT NOT NULL DEFAULT ''");
addColumn('places','checked_on',"TEXT NOT NULL DEFAULT ''");
addColumn('places','source_url',"TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS places_province_status ON places(province_code,status)');
addColumn('places','google_place_id',"TEXT NOT NULL DEFAULT ''");
addColumn('places','is_sponsored','INTEGER NOT NULL DEFAULT 0');
addColumn('users','status',"TEXT NOT NULL DEFAULT 'active'");
addColumn('users','provider',"TEXT NOT NULL DEFAULT 'local'");
addColumn('users','provider_id',"TEXT NOT NULL DEFAULT ''");
addColumn('users','phone',"TEXT NOT NULL DEFAULT ''");
addColumn('users','avatar_url',"TEXT NOT NULL DEFAULT ''");

db.exec(`
  CREATE TABLE IF NOT EXISTS phone_otps (
    phone TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS users_provider_idx ON users(provider, provider_id);
  CREATE INDEX IF NOT EXISTS users_phone_idx ON users(phone);
`);

db.exec(`
 CREATE TABLE IF NOT EXISTS travel_safety_reports (
   id TEXT PRIMARY KEY,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   category TEXT NOT NULL CHECK (category IN ('overcharging','transport','scam','danger','other')),
   title TEXT NOT NULL,
   description TEXT NOT NULL,
   location_name TEXT NOT NULL,
   lat REAL NOT NULL,
   lon REAL NOT NULL,
   photo TEXT NOT NULL DEFAULT '',
   status TEXT NOT NULL CHECK (status IN ('pending','verified','rejected','resolved')) DEFAULT 'pending',
   admin_note TEXT NOT NULL DEFAULT '',
   created_at TEXT NOT NULL,
   updated_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS travel_safety_status ON travel_safety_reports(status, updated_at DESC);
 CREATE TABLE IF NOT EXISTS safety_media (
   filename TEXT PRIMARY KEY,
   owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   created_at TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS campaigns (
   id TEXT PRIMARY KEY,
   title TEXT NOT NULL,
   subtitle TEXT NOT NULL DEFAULT '',
   banner_url TEXT NOT NULL DEFAULT '',
   target_place_slug TEXT,
   target_url TEXT NOT NULL DEFAULT '',
   category TEXT NOT NULL DEFAULT '',
   region TEXT NOT NULL DEFAULT '',
   badge TEXT NOT NULL DEFAULT '',
   start_date TEXT,
   end_date TEXT,
   status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published','expired')),
   priority INTEGER NOT NULL DEFAULT 0,
   created_at TEXT NOT NULL,
   updated_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS campaigns_status_priority ON campaigns(status, priority DESC, updated_at DESC);
 CREATE TABLE IF NOT EXISTS campaign_events (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
   event_type TEXT NOT NULL CHECK(event_type IN ('impression','click')),
   created_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS campaign_events_count ON campaign_events(campaign_id,event_type);
 CREATE TABLE IF NOT EXISTS place_events (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   place_slug TEXT NOT NULL,
   event_type TEXT NOT NULL CHECK(event_type IN ('view','direction','phone','line','website','favorite','add_trip','sme_impression')),
   created_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS place_events_slug_type ON place_events(place_slug, event_type);
`);



// The previous event constraint did not include LINE. Keep all existing event IDs and times.
const eventSchema=db.prepare("SELECT sql FROM sqlite_master WHERE name='place_events' AND type='table'").get().sql;
if(!eventSchema.includes("'line'")){
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE place_events_next (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      place_slug TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK(event_type IN ('view','direction','phone','line','website','favorite','add_trip','sme_impression')),
      created_at TEXT NOT NULL
    );
    INSERT INTO place_events_next(id,place_slug,event_type,created_at)
      SELECT id,place_slug,event_type,created_at FROM place_events;
    DROP TABLE place_events;
    ALTER TABLE place_events_next RENAME TO place_events;
    CREATE INDEX place_events_slug_type ON place_events(place_slug,event_type);
    COMMIT;`);
}

// Business data is additive: no pre-existing places or accounts are rewritten.
db.exec(`
 CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, type TEXT NOT NULL, contact_email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','suspended')),
  admin_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS place_owners (
  place_slug TEXT PRIMARY KEY REFERENCES places(slug) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  attached_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS place_owners_business ON place_owners(business_id);
 CREATE TABLE IF NOT EXISTS business_media (
  filename TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS business_submissions (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('create','edit','claim')),
  place_slug TEXT, payload_json TEXT NOT NULL DEFAULT '{}',
  evidence TEXT NOT NULL DEFAULT '', base_updated_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending','approved','rejected')),
  admin_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  reviewed_at TEXT
 );
 CREATE INDEX IF NOT EXISTS business_submissions_status ON business_submissions(status,updated_at);
 CREATE INDEX IF NOT EXISTS business_submissions_business ON business_submissions(business_id,updated_at);
`);

// v2.6: account-owned trip plans. Additive migration; leaves v2.1-v2.5 records intact.
db.exec(`
 CREATE TABLE IF NOT EXISTS user_itineraries (
   id TEXT PRIMARY KEY,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   title TEXT NOT NULL,
   days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 7),
   hours_per_day INTEGER NOT NULL CHECK(hours_per_day BETWEEN 2 AND 12),
   currency TEXT NOT NULL,
   budget REAL,
   travel_mode TEXT NOT NULL CHECK(travel_mode IN ('driving','walking','transit')),
   days_json TEXT NOT NULL,
   created_at TEXT NOT NULL,
   updated_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS itinerary_by_user ON user_itineraries(user_id,updated_at);
`);
addColumn('user_itineraries','budget_breakdown_json',"TEXT NOT NULL DEFAULT '{}'");
addColumn('user_itineraries','start_date',"TEXT NOT NULL DEFAULT ''");
addColumn('user_itineraries','travelers','INTEGER NOT NULL DEFAULT 1 CHECK(travelers BETWEEN 1 AND 20)');
addColumn('user_itineraries','vehicles','INTEGER NOT NULL DEFAULT 1 CHECK(vehicles BETWEEN 1 AND travelers)');
addColumn('user_itineraries','client_draft_id','TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS itinerary_client_draft ON user_itineraries(user_id,client_draft_id) WHERE client_draft_id IS NOT NULL');
db.exec(`CREATE TABLE IF NOT EXISTS itinerary_shares (
  itinerary_id TEXT PRIMARY KEY REFERENCES user_itineraries(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
)`);
addColumn('itinerary_shares','include_budget','INTEGER NOT NULL DEFAULT 0');

// v2.7: Custom User Collection Folders (categorize places by province or theme)
db.exec(`
  CREATE TABLE IF NOT EXISTS user_folders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT DEFAULT '#172B23',
    icon TEXT DEFAULT '📁',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS folder_by_user ON user_folders(user_id,created_at);
  CREATE TABLE IF NOT EXISTS folder_places (
    folder_id TEXT NOT NULL REFERENCES user_folders(id) ON DELETE CASCADE,
    place_slug TEXT NOT NULL REFERENCES places(slug) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    PRIMARY KEY(folder_id,place_slug)
  );
`);

// Immutable-by-API administrative audit trail, append-only and local-only.
// Older databases are upgraded additively and are never cleared.
db.exec(`
 CREATE TABLE IF NOT EXISTS audit_events (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   occurred_at TEXT NOT NULL,
   actor_type TEXT NOT NULL,
   actor_id TEXT NOT NULL,
   action TEXT NOT NULL,
   entity_type TEXT NOT NULL,
   entity_id TEXT NOT NULL,
   context_json TEXT NOT NULL DEFAULT '{}'
 );
 CREATE INDEX IF NOT EXISTS audit_events_by_date ON audit_events(id DESC);
 CREATE INDEX IF NOT EXISTS audit_events_entity ON audit_events(entity_type,entity_id,id DESC);
`);
const writeAudit = db.prepare('INSERT INTO audit_events(occurred_at,actor_type,actor_id,action,entity_type,entity_id,context_json) VALUES(?,?,?,?,?,?,?)');
function audit(actorType,actorId,action,entityType,entityId,context={}){
  // No session tokens, passwords, email addresses or entire payloads are logged.
  writeAudit.run(new Date().toISOString(),actorType,String(actorId),action,entityType,String(entityId),JSON.stringify(context));
}
function adminPlaceQuery(params){
  const status=params.get('status')||'all',province=params.get('province')||'';
  const freshness=params.get('freshness')||'all';
  if(!['all','unverified','stale','recent'].includes(freshness))fail(400,'Invalid verification filter');
  if(!['all','draft','published','archived'].includes(status))fail(400,'Invalid place status');
  if(province&&!osmPlaces.PROVINCE_PATTERN.test(province))fail(400,'Invalid province');
  const filters=[];
  if(status!=='all')filters.push(['status=?',status]);
  if(province)filters.push(['province_code=?',province]);
  if(freshness==='unverified')filters.push(['checked_on=?','']);
  if(freshness==='stale'||freshness==='recent'){
    const cutoff=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
    filters.push([freshness==='stale'?"checked_on<>'' AND checked_on<?":"checked_on>=?",cutoff]);
  }
  return {select:'*',from:'places',filters,search:['slug','name_en','name_th','location_en','location_th'],
    order:'updated_at DESC,slug',defaultLimit:25};
}

function placeCsv(rows){
  const headings=['slug','name_th','name_en','location_th','location_en','category','province_code','status','checked_on','source_url','lat','lon'];
  function cell(value){
    let string=String(value??'');
    if(/^[\t\r\n]|^\s*[=+@-]/.test(string)&&typeof value!=='number')string="'"+string;
    return '"'+string.replaceAll('"','""')+'"';
  }
  return '\uFEFF'+[headings.join(','),...rows.map(row=>headings.map(heading=>cell(row[heading])).join(','))].join('\r\n')+'\r\n';
}

function updatePlaceState(req,row,action,now){
  db.prepare('UPDATE places SET status=?,updated_at=? WHERE slug=?').run(action==='archive'?'archived':'draft',now,row.slug);
  auditAdmin(req,'place.'+action,'place',row.slug,{before:placeAuditSummary(row)});
}

function placeAuditSummary(row){
 return row ? {name:row.name_en,status:row.status,category:row.category,province:row.province_code,checkedOn:row.checked_on} : null;
}
const SETUP_TOKEN = crypto.randomBytes(9).toString('hex');
const CATEGORIES = new Set(['nature', 'food', 'stay', 'culture', 'shop', 'fuel']);
const REGIONS = new Set(['north', 'south', 'central', 'northeast', 'east', 'west', 'world']);
const CURRENCIES=new Set(['THB','USD','EUR','JPY','GBP']);
const REQUIRE_VERIFICATION=deployment.publicMode||process.env.UNFOLD_REQUIRE_EMAIL_VERIFICATION==='1';
const USER_SESS_AGE = 14 * 24 * 60 * 60;
const SESS_AGE = 12 * 60 * 60; // 12 hours
const limits = new Map();
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.ico':'image/x-icon'};
function reply(res,status,body,headers={}) {
  const data=Buffer.from(JSON.stringify(body));
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Content-Length':String(data.length),...headers});res.end(data);
}
function fail(status,message){const e=new Error(message);e.status=status;throw e;}
function validString(v,max,label,{required=false}={}){
  if(v == null)v=''; if(typeof v !== 'string')fail(400,`${label} must be text`);
  const s=v.trim();if(s.length>max || required&&!s)fail(400,`${label} is required or too long`);return s;
}
function imagePath(value){
  const v=validString(value,256,'image');
  if(!v)return '';
  if(!/^\/uploads\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(v))fail(400,'Image must come from the Admin upload tool');
  if(!fs.existsSync(path.join(UPLOADS,path.basename(v))))fail(400,'Uploaded image no longer exists');
  return v;
}
function placeStoredHours(row){
 try{
   const hours=JSON.parse(row.opening_hours_json||'{}');
   return hours&&typeof hours==='object'&&!Array.isArray(hours)?hours:{};
 }catch{return {};}
}

function normalizeWeeklyHours(hours){
 if(!hours||typeof hours!=='object'||Array.isArray(hours))fail(400,'Invalid opening hours');
 const weekly={};
 for(const [day,values] of Object.entries(hours)){
   if(!/^[0-6]$/.test(day)||!Array.isArray(values)||values.length>4)fail(400,'Invalid daily opening hours');
   const spans=values.map(value=>{
     if(!Array.isArray(value)||value.length!==2)fail(400,'Use a start and end time for each interval');
     const [start,end]=value.map(visitSchedule.minutes);
     if(start===null||end===null||start>=end)fail(400,'Opening time must be before closing time');
     return [start,end];
   }).sort((a,b)=>a[0]-b[0]);
   if(spans.some(([start],i)=>i&&start<spans[i-1][1]))fail(400,'Opening intervals cannot overlap');
   weekly[day]=spans.map(pair=>pair.map(visitSchedule.clock));
 }
 return weekly;
}

function normalizeAdminPlace(body,prev){
 if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Invalid place');
 if(prev&&body.baseUpdatedAt!==undefined&&body.baseUpdatedAt!==prev.updated_at){
   fail(409,'ข้อมูลนี้มีการเปลี่ยนแปลงแล้ว กรุณาโหลดรายการล่าสุดก่อนบันทึก');
 }
 const fields={...body};
 if(Object.hasOwn(body,'weeklyHours'))fields.openingHours=normalizeWeeklyHours(body.weeklyHours);
 if(prev&&fields.openingHours===undefined&&fields.opening_hours_json===undefined)fields.opening_hours_json=prev.opening_hours_json;
 const keepCover=!!prev&&!Object.hasOwn(body,'photo');
 const keepGallery=!!prev&&!Object.hasOwn(body,'gallery');
 const place=normalize(fields,{allowMissingCover:!!prev&&(guidePlaces.has(prev.slug)||osmPlaces.ID_PATTERN.test(prev.slug)||(keepCover&&!!prev.cover))});
 if(keepCover)place.cover=prev.cover;
 if(keepGallery)place.gallery=JSON.parse(prev.gallery_json||'[]');
 if(Object.hasOwn(body,'province')){
   const province=validString(body.province,5,'Province').toUpperCase();
   const catalog=province?osmPlaces.listProvinces(DATA).provinces:[];
   if(province&&(!osmPlaces.PROVINCE_PATTERN.test(province)||(catalog.length&&!catalog.some(row=>row.id===province)))){
     fail(400,'Unknown Thai province');
   }
   place.provinceCode=province;
 }
 if(Object.hasOwn(body,'checkedOn')){
   const date=validString(body.checkedOn,10,'Checked date');
   if(date&&!visitSchedule.dateISO(date))fail(400,'Invalid checked date');
   place.checkedOn=date;
 }
 if(Object.hasOwn(body,'sourceUrl')){
   place.sourceUrl=validString(body.sourceUrl,500,'Source URL');
   if(place.sourceUrl){
     let url;
     try{url=new URL(place.sourceUrl);}catch{fail(400,'Invalid source URL');}
     if(!['http:','https:'].includes(url.protocol)||url.username||url.password)fail(400,'Use a public HTTP or HTTPS source URL');
     place.sourceUrl=url.href;
   }
 }
 return place;
}

function normalize(p,{allowMissingCover=false}={}){
  if(!p||typeof p!=='object'||Array.isArray(p))fail(400,'Invalid place');
  const r={
    name_en:validString(p.en,120,'English name',{required:true}),
    name_th:validString(p.th,120,'Thai name'),
    location_en:validString(p.locEn,160,'English location',{required:true}),
    location_th:validString(p.locTh,160,'Thai location'),
    category:validString(p.category,20,'category'),
    region:validString(p.region,20,'region'),
    lat:p.lat===''||p.lat==null?null:Number(p.lat),
    lon:p.lon===''||p.lon==null?null:Number(p.lon),
    visit:validString(p.visit,40,'visit'),
    description_en:validString(p.storyEn,2000,'English description'),
    description_th:validString(p.storyTh,2000,'Thai description'),
    cover:imagePath(p.photo),
    gallery:[], featured:p.featured===true?1:0,
    status:p.status==='published'?'published':(p.status==='archived'?'archived':'draft'),
    price_from:p.priceFrom===''||p.priceFrom==null?null:Number(p.priceFrom),
    price_currency:validString(p.currency||'THB',3,'Currency'),
    is_sme:p.isSme===true||p.is_sme===1||p.is_sme==='1'?1:0,
    sme_type:validString(p.smeType||p.sme_type,40,'SME type'),
    spotlight_badge:validString(p.spotlightBadge||p.spotlight_badge,50,'Spotlight badge'),
    local_story_th:validString(p.localStoryTh||p.local_story_th,3000,'Local story TH'),
    local_story_en:validString(p.localStoryEn||p.local_story_en,3000,'Local story EN'),
    contact_phone:validString(p.contactPhone||p.contact_phone,40,'Contact phone'),
    contact_website:validString(p.contactWebsite||p.contact_website,300,'Contact website'),
    contact_line:validString(p.contactLine||p.contact_line,100,'Contact LINE'),
    opening_hours_json:typeof p.openingHours==='object'?JSON.stringify(p.openingHours):validString(p.opening_hours_json||'{}',2000,'Opening hours'),
    google_place_id:validString(p.googlePlaceId||p.google_place_id,120,'Google Place ID'),
    is_sponsored:p.isSponsored===true||p.is_sponsored===1||p.is_sponsored==='1'?1:0
  };
  if(!CATEGORIES.has(r.category))fail(400,'Invalid category');
  if(!CURRENCIES.has(r.price_currency))fail(400,'Unsupported currency');
  if(r.price_from!==null&&(!Number.isFinite(r.price_from)||r.price_from<0||r.price_from>10_000_000))fail(400,'Invalid starting price');
  if(!REGIONS.has(r.region))fail(400,'Invalid region');
  if(r.lat!==null && (!Number.isFinite(r.lat)||r.lat< -85||r.lat>85))fail(400,'Invalid latitude');
  if(r.lon!==null && (!Number.isFinite(r.lon)||r.lon< -180||r.lon>180))fail(400,'Invalid longitude');
  const rawGallery = p.gallery == null ? [] : p.gallery;
  if(!Array.isArray(rawGallery)||rawGallery.length>8)fail(400,'Gallery accepts up to 8 photos');
  r.gallery=[...new Set(rawGallery.map(imagePath).filter(Boolean))];
  if(r.status==='published'&&(r.lat===null||r.lon===null||(!r.cover&&!allowMissingCover)))fail(400,allowMissingCover?'Publishing requires coordinates':'Publishing requires coordinates and a photo');
  return r;
}
function rowToPlace(row,includeAdmin=false){
  const storedHours=placeStoredHours(row);
  const shopHours=shopPages.openingHours(row.slug);
  const effectiveHours=shopHours?
    {...Object.fromEntries(Object.entries(storedHours).filter(([day,value])=>/^[0-6]$/.test(day)&&Array.isArray(value))),...shopHours}:storedHours;
  const result={id:row.slug,en:row.name_en,th:row.name_th||row.name_en,locEn:row.location_en,locTh:row.location_th||row.location_en,
    category:row.category,region:row.region,lat:row.lat,lon:row.lon,visit:row.visit,
    storyEn:row.description_en,storyTh:row.description_th||row.description_en,
    photo:row.cover,gallery:JSON.parse(row.gallery_json||'[]'),featured:!!row.featured,priceFrom:row.price_from??null,currency:row.price_currency||'THB',
    isSme:!!row.is_sme,smeType:row.sme_type||'',spotlightBadge:row.spotlight_badge||'',
    localStoryTh:row.local_story_th||'',localStoryEn:row.local_story_en||'',
    contactPhone:row.contact_phone||'',contactWebsite:row.contact_website||'',contactLine:row.contact_line||'',
    openingHours:effectiveHours,province:row.province_code||'',checkedOn:row.checked_on||'',sourceUrl:row.source_url||'',
    googlePlaceId:row.google_place_id||'',isSponsored:!!row.is_sponsored};
  if(includeAdmin)Object.assign(result,{
    status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,
    storedHours,hoursFromShop:!!shopHours,photoRequired:!guidePlaces.has(row.slug)
  });
  return result;
}
const getRow=db.prepare('SELECT * FROM places WHERE slug=?');
const getPublic=db.prepare("SELECT * FROM places WHERE status='published' ORDER BY featured DESC,updated_at DESC");
const getAdmin=db.prepare('SELECT * FROM places ORDER BY updated_at DESC');
function pwHash(password,salt){return crypto.scryptSync(password,salt,64,{maxmem:128*1024*1024}).toString('hex');}
function hashToken(token){return crypto.createHash('sha256').update(token).digest('hex');}
function cookieFor(token,req){const parts=[`unfold_admin=${token||''}`,'HttpOnly','SameSite=Strict','Path=/api/admin',`Max-Age=${token?SESS_AGE:0}`];if(deployment.isSecure(req))parts.push('Secure');return parts.join('; ');}
const masterAdmin={id:'1',username:'admin',name:'ผู้ดูแลหลัก',role:'admin',status:'active'};
const adminMfa=createAdminMfa(db);
const supportCases=createSupportCases(db);
const reservations=createReservations(db);
const promotions=createPromotions(db,{
  enabled:!deployment.publicMode||process.env.UNFOLD_PAID_PROMOTIONS==='1',
  initialPhone:process.env.UNFOLD_PROMPTPAY_PHONE,
  initialLabel:process.env.UNFOLD_PROMPTPAY_RECEIVER_NAME
});
db.exec("CREATE TABLE IF NOT EXISTS business_review_reads (business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE, seen_at TEXT NOT NULL)");
db.exec("CREATE TABLE IF NOT EXISTS account_deleted_media (kind TEXT NOT NULL CHECK(kind IN ('review','safety')), filename TEXT NOT NULL, PRIMARY KEY(kind,filename))");

function removeDeletedAccountMedia(){
  const rows=db.prepare('SELECT kind,filename FROM account_deleted_media ORDER BY rowid LIMIT 100').all();
  if(!rows.length)return;
  withMediaLock(DATA,0,()=>{
    const clear=db.prepare('DELETE FROM account_deleted_media WHERE kind=? AND filename=?');
    for(const {kind,filename} of rows){
      if(/^[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(filename)){
        const dir=kind==='review'?REVIEW_UPLOADS:SAFETY_UPLOADS;
        try{fs.unlinkSync(path.join(dir,filename));}
        catch(error){if(error.code!=='ENOENT')continue;}
      }
      clear.run(kind,filename);
    }
  });
}
removeDeletedAccountMedia();
setInterval(removeDeletedAccountMedia,60000).unref();

function revokeAdminSessions(actorId){
  if(actorId==='1')db.prepare('DELETE FROM sessions WHERE member_id IS NULL').run();
  else db.prepare('DELETE FROM sessions WHERE member_id=?').run(actorId);
}
const requestActors=new WeakMap();
function newSession(res,req,memberId=null){
 const token=crypto.randomBytes(32).toString('hex');
 const previous=tokenOf(req);
 if(previous)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(previous));
 db.prepare('INSERT INTO sessions(token_hash,expires_at,member_id) VALUES(?,?,?)')
  .run(hashToken(token),Math.floor(Date.now()/1000)+SESS_AGE,memberId);
 res.setHeader('Set-Cookie',cookieFor(token,req));
}
function tokenOf(req){const m=/(?:^|;\s*)unfold_admin=([a-f0-9]{64})/.exec(req.headers.cookie||'');return m?.[1]||null;}
function adminActor(req){
 if(requestActors.has(req))return requestActors.get(req);
 const token=tokenOf(req);
 let actor=null;
 if(token){
   const session=db.prepare('SELECT member_id FROM sessions WHERE token_hash=? AND expires_at>?')
     .get(hashToken(token),Math.floor(Date.now()/1000));
   if(session){
     actor=session.member_id?
       db.prepare("SELECT id,username,name,role,status FROM admin_team WHERE id=? AND status='active'").get(session.member_id)||null:
       masterAdmin;
   }
 }
 requestActors.set(req,actor);
 return actor;
}
function requireAdmin(req){
 const actor=adminActor(req);
 if(!actor)fail(401,'Sign in as an admin first');
 if(!adminRoles.allowed(actor.role,adminRoles.capability(new URL(req.url,'http://localhost').pathname))){
   fail(403,'Your admin role does not have permission for this action');
 }
 return actor;
}
function auditAdmin(req,action,entityType,entityId,context){
 audit('admin',requireAdmin(req).id,action,entityType,entityId,context);
}
function teamUsername(value){
 const name=validString(value,40,'Username',{required:true}).toLowerCase();
 if(!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(name)||name==='admin')fail(400,'Choose a distinct staff username');
 return name;
}
function teamPassword(value){
 const password=validString(value,128,'Password',{required:true});
 if(password.length<12)fail(400,'Password must contain at least 12 characters');
 return password;
}
function checkOrigin(req){
  if(!deployment.allowsOrigin(req))fail(403,'Cross-origin requests are not allowed');
}
function checkHost(req){
  if(!deployment.allowsHost(req))fail(403,'This address or connection is not configured for GoAround');
}
async function jsonBody(req){
  if(!String(req.headers['content-type']||'').startsWith('application/json'))fail(415,'Send application/json');
  let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>8_000_000)fail(413,'Request too large');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'Invalid JSON body');}
}
function attemptAllowed(ip){
  const now=Date.now(),entry=limits.get(ip)||{count:0,reset:now+15*60_000};
  if(now>entry.reset){entry.count=0;entry.reset=now+15*60_000;}
  entry.count++;limits.set(ip,entry);
  const max=ip==='local'||ip==='127.0.0.1'||ip==='::1'||ip==='::ffff:127.0.0.1'?60:8;
  return entry.count<=max;
}
function uploadImageTo(body,destination=UPLOADS,prefix='/uploads/'){ const data=validString(body?.dataUrl,8_000_000,'dataUrl',{required:true});const match=/^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=]+)$/i.exec(data);if(!match)fail(400,'Only PNG, JPEG, and WebP images accepted');
  const buf=Buffer.from(match[2],'base64');if(buf.length<64||buf.length>5*1024*1024)fail(400,'Image must be 64 bytes to 5 MB');
  const tag=match[1].toLowerCase(),detected=buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff?'jpeg':buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'png':buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP'?'webp':null;
  if(detected!==tag)fail(400,'Invalid image signature');const ext=tag==='jpeg'?'jpg':tag;const filename=crypto.randomUUID()+'.'+ext;
  fs.writeFileSync(path.join(destination,filename),buf,{flag:'wx'});return {url:prefix+filename,size:buf.length};
}
// Account + community features use distinct sessions from the local Admin.
function userCookie(token,req){const parts=[`unfold_user=${token||''}`,'HttpOnly','SameSite=Strict','Path=/',`Max-Age=${token?USER_SESS_AGE:0}`];if(deployment.isSecure(req))parts.push('Secure');return parts.join('; ');}
function userToken(req){return /(?:^|;\s*)unfold_user=([a-f0-9]{64})/.exec(req.headers.cookie||'')?.[1]||null;}
function userSession(req){const token=userToken(req);if(!token)return null;return db.prepare('SELECT u.id,u.name,u.email,u.phone,u.provider,u.avatar_url,u.email_verified,u.status FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hashToken(token),Math.floor(Date.now()/1000))||null;}
function userPublic(user){return user?{id:user.id,name:user.name,email:user.email,phone:user.phone||'',provider:user.provider||'local',avatarUrl:user.avatar_url||'',emailVerified:!!user.email_verified,status:user.status||'active'}:null;}
function requireUser(req){const user=userSession(req);if(!user)fail(401,'Sign in to continue');if(user.status==='suspended')fail(403,'Your account has been suspended. Please contact Admin.');return user;}
function issueUserSession(req,res,id){const token=crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO user_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token),id,Math.floor(Date.now()/1000)+USER_SESS_AGE);res.setHeader('Set-Cookie',userCookie(token,req));}
function normalizeItinerary(b,previous){
 if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'Invalid trip');
 const title=validString(b.title,100,'Trip name',{required:true}),days=Number(b.days),hoursPerDay=Number(b.hoursPerDay);
 if(!Number.isInteger(days)||days<1||days>7)fail(400,'Days must be 1 to 7');
 if(!Number.isInteger(hoursPerDay)||hoursPerDay<2||hoursPerDay>12)fail(400,'Hours per day must be 2 to 12');
 const currency=validString(b.currency||'THB',3,'Currency'),travelMode=validString(b.travelMode||'driving',12,'Travel mode');
 if(!CURRENCIES.has(currency))fail(400,'Invalid currency');
 if(!['driving','walking','transit'].includes(travelMode))fail(400,'Invalid travel mode');
  const travelers=Number(b.travelers??previous?.travelers??1);
  if(!Number.isInteger(travelers)||travelers<1||travelers>20)fail(400,'Travelers must be 1 to 20');
  const vehicles=travelMode==='driving'?Number(b.vehicles??Math.min(previous?.vehicles??1,travelers)):1;
  if(!Number.isInteger(vehicles)||vehicles<1||vehicles>travelers)fail(400,'Vehicles must be between 1 and the number of travelers');
 const budget=b.budget===''||b.budget==null?null:Number(b.budget);
 if(budget!==null&&(!Number.isFinite(budget)||budget<0||budget>100_000_000))fail(400,'Invalid budget');
 if(!Array.isArray(b.groups)||b.groups.length!==days)fail(400,'One group required per day');
 const groups=b.groups.map(g=>{
   if(!Array.isArray(g)||g.length>15)fail(400,'Invalid day group');
   return g.map(id=>{
     if(typeof id!=='string'||!/^[a-z0-9-]{1,65}$/.test(id))fail(400,'Invalid place');
     if(!osmPlaces.ID_PATTERN.test(id))publishedPlace(id);
     return id;
   });
 });
 const flat=groups.flat();if(flat.length>30||new Set(flat).size!==flat.length)fail(400,'Maximum 30 unique places per trip');
 const osmIds=flat.filter(id=>osmPlaces.ID_PATTERN.test(id));
 if(osmIds.length&&(osmPlaces.getByIds(DATA,osmIds)||[]).length!==osmIds.length)fail(400,'OpenStreetMap stop unavailable. Import the map data and try again.');
 const budgetBreakdown={};
 if(b.budgetBreakdown&&typeof b.budgetBreakdown==='object'&&!Array.isArray(b.budgetBreakdown)){
   for(const [k,v] of Object.entries(b.budgetBreakdown)){
      const amount=TravalCost.budgetAmount(v);
      if(['transport','fuel','food','accommodation','stay','activities','other','foodDailyPerPerson'].includes(k)&&amount!==null&&amount<=100_000_000){
        budgetBreakdown[k]=amount;
     }
   }
 }
 const startDate=visitSchedule.dateISO(b.startDate);
 if(b.startDate&&!startDate)fail(400,'Invalid departure date');
  return {title,days,hoursPerDay,currency,travelMode,travelers,vehicles,budget,groups,budgetBreakdown,startDate};
}
function itineraryPublic(row,includeOsmPlaces=false){
 const groups=JSON.parse(row.days_json).map(g=>g.filter(id=>{
  if(osmPlaces.ID_PATTERN.test(id))return true;
  const p=getRow.get(id);return !!p&&p.status==='published';
 }));
 const osmIds=includeOsmPlaces?groups.flat().filter(id=>osmPlaces.ID_PATTERN.test(id)):[];
 const details=osmIds.length?{osmPlaces:osmPlaces.getByIds(DATA,osmIds)||[]}:{};
 const budgetBreakdown=itineraryBudget(row);
 return {id:row.id,title:row.title,days:row.days,hoursPerDay:row.hours_per_day,
   budget:row.budget,currency:row.currency,travelMode:row.travel_mode,travelers:row.travelers,vehicles:row.vehicles,
  budgetBreakdown,startDate:row.start_date||'',
  groups,...details,createdAt:row.created_at,updatedAt:row.updated_at};
}

function itineraryBudget(row) {
  try { return JSON.parse(row.budget_breakdown_json || '{}') || {}; }
  catch { return {}; }
}
function itineraryUpdatedAt(row) {
  return new Date(Math.max(Date.now(), (Date.parse(row.updated_at) || 0)+1)).toISOString();
}
function findTripPlaces(ids) {
  const osmIds=ids.filter(id=>osmPlaces.ID_PATTERN.test(id));
  const result=new Map((osmIds.length ? osmPlaces.getByIds(DATA,osmIds) || [] : []).map(place=>[place.id,place]));
  for(const id of ids){
    if(osmPlaces.ID_PATTERN.test(id))continue;
    const row=getRow.get(id);
    if(row?.status==='published')result.set(id,rowToPlace(row));
  }
  return result;
}
function saveItineraryGroups(row,groups,budget) {
  db.prepare('UPDATE user_itineraries SET days_json=?,budget_breakdown_json=?,updated_at=? WHERE id=? AND user_id=?')
    .run(JSON.stringify(groups),JSON.stringify(budget),itineraryUpdatedAt(row),row.id,row.user_id);
}
function appendItineraryStop(row,placeId,dayIndex,recalculate=false) {
  const groups=JSON.parse(row.days_json);
  if(!Number.isInteger(dayIndex)||dayIndex<0||dayIndex>=groups.length)fail(400,'เลือกวันในทริปนี้');
  if(groups.flat().includes(placeId))fail(409,'จุดนี้อยู่ในทริปแล้ว');
  if(groups[dayIndex].length>=15)fail(400,'แต่ละวันมีจุดแวะได้สูงสุด 15 แห่ง');
  if(groups.flat().length>=30)fail(400,'ทริปนี้ใส่จุดแวะได้สูงสุด 30 แห่ง');
  groups[dayIndex].push(placeId);
  const places=findTripPlaces(groups.flat());
  if(!places.has(placeId))fail(404,'หาสถานที่นี้ไม่เจอ');
  const b=itineraryBudget(row);
  if(recalculate&&row.currency==='THB'){
    const days=groups.map(group=>group.map(id=>places.get(id)).filter(Boolean));
    const legs=days.flatMap(day=>TravalRoute.estimate(day,row.travel_mode).legs);
    Object.assign(b,TravalCost.estimateBudget({days:row.days,travelers:row.travelers,vehicles:row.vehicles,
      travelMode:row.travel_mode,legs,places:days.flat(),foodDailyPerPerson:b.foodDailyPerPerson}));
  }
  saveItineraryGroups(row,groups,b);
}
const tripTeams=createTripTeams(db,{
  fail,findPlaces:findTripPlaces,readBudget:itineraryBudget,saveGroups:saveItineraryGroups,
  tripSummary:row=>({...TravalCost.budgetSummary(row.budget,itineraryBudget(row),row.travelers),
    currency:row.currency,travelers:row.travelers}),
  addStop:(row,placeId,dayIndex)=>appendItineraryStop(row,placeId,dayIndex,true)
});
// Tommy: OpenStreetMap places (osm-n123 …) in a user's Saved / Trip lists. They are not in the places table, so they
// live in their own table; positions share one numbering with user_collections so the list order is kept.
db.exec(`CREATE TABLE IF NOT EXISTS user_osm_collections (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  osm_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('saved','trip')), position INTEGER NOT NULL,
  PRIMARY KEY (user_id,osm_id,kind))`);
function collectionWithOsm(userId,kind){
  const team=db.prepare("SELECT c.place_slug AS id,c.position FROM user_collections c JOIN places p ON p.slug=c.place_slug WHERE c.user_id=? AND c.kind=? AND p.status='published'").all(userId,kind);
  const osm=db.prepare('SELECT osm_id AS id,position FROM user_osm_collections WHERE user_id=? AND kind=?').all(userId,kind);
  return [...team,...osm].sort((a,b)=>a.position-b.position).map(r=>r.id);
}
function collectionList(userId,kind){return db.prepare("SELECT c.place_slug FROM user_collections c JOIN places p ON p.slug=c.place_slug WHERE c.user_id=? AND c.kind=? AND p.status='published' ORDER BY c.position ASC").all(userId,kind).map(r=>r.place_slug);}
function reviewPublic(r,own=false){const item={id:r.id,placeId:r.place_slug,name:r.name,stars:r.stars,text:r.text,photo:r.photo,status:r.status,createdAt:r.created_at,updatedAt:r.updated_at};if(!own)delete item.status;return item;}
const pickReviews=db.prepare('SELECT r.*,u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.place_slug=? AND r.status=\'approved\' ORDER BY r.updated_at DESC LIMIT 100');
function safeReviewImage(photo,userId){if(!photo)return '';const m=/^\/review-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(photo);if(!m)fail(400,'Use a photo uploaded through the review form');const found=db.prepare('SELECT owner_id FROM review_media WHERE filename=?').get(m[1]);if(!found||found.owner_id!==userId)fail(403,'Review photo belongs to another user or is missing');return photo;}
function reviewFileAccess(req,fileName){const entry=db.prepare('SELECT owner_id FROM review_media WHERE filename=?').get(fileName);if(!entry)return false;const user=userSession(req);if(user?.id===entry.owner_id||adminRoles.allowed(adminActor(req)?.role,'moderator'))return true;return !!db.prepare("SELECT 1 FROM reviews r WHERE r.photo=? AND r.status='approved' AND EXISTS(SELECT 1 FROM places p WHERE p.slug=r.place_slug AND p.status='published')").get('/review-media/'+fileName);}
function normalReview(b,userId){if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'Invalid review');const stars=Number(b.stars);if(!Number.isInteger(stars)||stars<1||stars>5)fail(400,'Rating must be 1 to 5 stars');const body=validString(b.text,1500,'Review text',{required:true});if(body.length<10)fail(400,'Review must be at least 10 characters');const photo=safeReviewImage(b.photo,userId);return {stars,text:body,photo};}
function publishedPlace(id){const row=getRow.get(id);if(!row||row.status!=='published')fail(404,'Published place not found');return row;}
function allowUserAttempt(req,label){if(!attemptAllowed(label+':'+(deployment.address(req))))fail(429,'Too many attempts; try again in 15 minutes');}
function normalizePhone(input){
  const clean=String(input||'').replace(/[\s\-\(\)]/g,'');
  if(!/^(\+?66|0)[0-9]{8,10}$/.test(clean)&&!/^\+[1-9][0-9]{7,14}$/.test(clean)){
    fail(400,'Invalid phone number format. Please enter a valid mobile number (e.g., 0812345678 or +66812345678)');
  }
  return clean.startsWith('0')?'+66'+clean.slice(1):clean.startsWith('+')?clean:'+'+clean;
}
function validateEmail(input){const email=validString(input,254,'Email',{required:true}).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Invalid email address');return email;}
function newAccountToken(userId,purpose){
  const token=crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM account_tokens WHERE user_id=? AND purpose=?').run(userId,purpose);
  db.prepare('INSERT INTO account_tokens(token_hash,user_id,purpose,expires_at,created_at) VALUES(?,?,?,?,?)')
    .run(hashToken(token),userId,purpose,Math.floor(Date.now()/1000)+(purpose==='verify'?86400:1800),new Date().toISOString());
  return token;
}
function consumeToken(token,purpose){
  if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token))fail(400,'Invalid or expired link');
  const key=hashToken(token),row=db.prepare('SELECT * FROM account_tokens WHERE token_hash=? AND purpose=? AND expires_at>?').get(key,purpose,Math.floor(Date.now()/1000));
  if(!row)fail(400,'Invalid or expired link');
  db.prepare('DELETE FROM account_tokens WHERE token_hash=?').run(key);
  return row.user_id;
}
function signInFromProvider(req,res,provider,fields,{demo=false,verified=true}={}){
  const providerId=validString(fields.providerId||fields.sub||fields.id||
    (demo?'id_'+crypto.randomUUID().slice(0,8):''),100,'Provider ID',{required:true});
  const linked=demo?null:db.prepare('SELECT * FROM users WHERE provider=? AND provider_id=?').get(provider,providerId);
  const email=linked?.email||validateEmail(fields.email);
  let user=linked||db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if(user?.status==='suspended')fail(403,'Your account has been suspended. Please contact Admin.');
  if(user&&!linked&&!demo)fail(409,'This email already has an account. Use the original sign-in method.');
  const isNew=!user;
  const avatarUrl=typeof fields.avatarUrl==='string'?fields.avatarUrl.slice(0,500):'';
  if(isNew){
    const id=crypto.randomUUID(),salt=crypto.randomBytes(16).toString('hex');
    const dummyPass=crypto.randomBytes(24).toString('hex');
    const safeName=typeof fields.name==='string'?fields.name.trim().slice(0,60):'';
    const name=safeName||email.split('@')[0].slice(0,60);
    db.prepare("INSERT INTO users(id,name,email,salt,password_hash,created_at,email_verified,status,provider,provider_id,avatar_url,phone) VALUES(?,?,?,?,?,?,?,'active',?,?,?,'')")
      .run(id,name,email,salt,pwHash(dummyPass,salt),new Date().toISOString(),verified?1:0,provider,providerId,avatarUrl);
    user=db.prepare('SELECT * FROM users WHERE id=?').get(id);
  }else if(demo){
    db.prepare("UPDATE users SET provider=?,provider_id=?,avatar_url=CASE WHEN avatar_url='' THEN ? ELSE avatar_url END WHERE id=?")
      .run(provider,providerId,avatarUrl,user.id);
    user=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  }
  issueUserSession(req,res,user.id);
  audit('user',user.id,'auth.social_login','users',user.id,{provider,isNew});
  return {user:userPublic(user),isNew};
}

function accountRedirect(res,location){
  res.writeHead(303,{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  res.end();
}
function facebookReturn(flow,error){
  return (flow?.page||'/login.html')+'?'+new URLSearchParams({facebook:error,next:flow?.next||'/profile.html'});
}

function accountMailConfig(){
  const key=process.env.UNFOLD_RESEND_API_KEY;
  const from=process.env.UNFOLD_EMAIL_FROM;
  const origin=deployment.publicUrl||process.env.UNFOLD_PUBLIC_URL;
  if(key&&from&&origin&&/^https:\/\/[^/?#]+$/.test(origin))return {mode:'email',key,from,origin};
  const local=!deployment.publicMode&&!key&&!from;
  return {mode:local?'dev-console':'unavailable'};
}
async function sendAccountMail(req,email,purpose,token){
  const config=accountMailConfig();
  if(config.mode==='unavailable')fail(503,'Email delivery is not configured');
  const query='/?'+(purpose==='verify'?'verify':'reset')+'='+token+'#profile';
  if(config.mode==='dev-console'){
    console.log(`[DEV MAIL ${purpose.toUpperCase()}] ${email} http://127.0.0.1:${req.socket.localPort||5173}${query}`);
    return config.mode;
  }
  const external=config.origin+query;
  const subject=purpose==='verify'?'Verify your GoAround email':'Reset your GoAround password';
  const action=purpose==='verify'?'verify your email address':'reset your password';
  let response;
  try{
    response=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(10000),
      body:JSON.stringify({from:config.from,to:[email],subject,
        text:'Open this one-time link to '+action+':\n'+external+'\n\nIf you did not request this, ignore this email.'})
    });
  }catch{
    console.error('Email provider did not respond');
  }
  if(!response?.ok){
    if(response)console.error('Email provider rejected request, status',response.status);
    fail(503,'Email service is temporarily unavailable');
  }
  return config.mode;
}
function parsedCoord(raw,label,min,max){const val=Number(raw);if(raw==null||raw===''||!Number.isFinite(val)||val<min||val>max)fail(400,`Invalid ${label}`);return val;}
function kmBetween(a,b,c,d){const rad=Math.PI/180,dlat=(c-a)*rad,dlon=(d-b)*rad;const h=Math.sin(dlat/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin(dlon/2)**2;return 6371.0088*2*Math.asin(Math.min(1,Math.sqrt(h)));}
function getNearby(u){
  const q=u.searchParams,lat=parsedCoord(q.get('lat'),'latitude',-85,85),lon=parsedCoord(q.get('lon'),'longitude',-180,180);
  const radiusKm=parsedCoord(q.get('radiusKm')??'25','radius',0.1,300);
  const category=q.get('category')||'all';if(category!=='all'&&!CATEGORIES.has(category))fail(400,'Invalid category');
  const currency=q.get('currency')||'THB';if(!CURRENCIES.has(currency))fail(400,'Invalid currency');
  const rawPrice=q.get('maxPrice');const maxPrice=rawPrice===null?null:parsedCoord(rawPrice,'price',0,10_000_000);
  const localOnly=q.get('localOnly')==='1'||q.get('localOnly')==='true'||q.get('smeOnly')==='1';
  const curated=getPublic.all()
    .filter(p=>p.lat!==null&&p.lon!==null&&(category==='all'||p.category===category)&&(!localOnly||p.is_sme===1))
    .map(p=>rowToPlace(p))
    .filter(p=>maxPrice===null||(p.priceFrom!==null&&p.currency===currency&&p.priceFrom<=maxPrice));
  const osm=q.get('includeOsm')==='1'&&!localOnly&&maxPrice===null?
    osmPlaces.nearbyCandidates(DATA,{lat,lon,radiusKm,category}):[];
  const curatedIds=new Set(curated.map(place=>place.id));
  const list=[...curated,...osm.filter(place=>!curatedIds.has(place.id))].map(place=>({place,distanceKm:kmBetween(lat,lon,place.lat,place.lon)}))
    .filter(x=>x.distanceKm<=radiusKm)
    .sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,100)
    .map(x=>({...x.place,distanceKm:Math.round(x.distanceKm*10)/10}));
  return {places:list,count:list.length,radiusKm,currency,unit:'km',localOnly};
}

function businessPublic(row){return row?{id:row.id,name:row.name,type:row.type,contactEmail:row.contact_email,phone:row.phone,website:row.website,description:row.description,status:row.status,note:row.admin_note,createdAt:row.created_at,updatedAt:row.updated_at}:null;}
function businessOf(userId){return db.prepare('SELECT * FROM businesses WHERE owner_id=?').get(userId)||null;}
function requireBusiness(req,approved=false){const user=requireUser(req),business=businessOf(user.id);if(!business)fail(403,'Create a business profile first');if(approved&&business.status!=='approved')fail(403,'Your business is waiting for Admin approval');return {user,business};}
const BUSINESS_TYPES=new Set(['food','stay','experience','other']);
function businessInfo(body){if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Invalid business profile');
 const name=validString(body.name,120,'Business name',{required:true});
 const type=validString(body.type,24,'Business type',{required:true});if(!BUSINESS_TYPES.has(type))fail(400,'Invalid business type');
 const contactEmail=validateEmail(body.contactEmail);
 const phone=validString(body.phone,40,'Phone');if(phone&&!/^[+0-9() .-]{6,40}$/.test(phone))fail(400,'Invalid phone');
 const website=validString(body.website,300,'Website');if(website){let url;try{url=new URL(website)}catch{fail(400,'Website must be a complete https URL')}if(url.protocol!=='https:'||!url.hostname||url.username||url.password)fail(400,'Use an HTTPS website without credentials');}
 const description=validString(body.description,1000,'Business details');return {name,type,contactEmail,phone,website,description};
}
function submissionPublic(row){return {id:row.id,businessId:row.business_id,action:row.action,placeId:row.place_slug,payload:JSON.parse(row.payload_json),evidence:row.evidence,baseUpdatedAt:row.base_updated_at,status:row.status,note:row.admin_note,createdAt:row.created_at,updatedAt:row.updated_at,reviewedAt:row.reviewed_at};}
function businessMediaAllowed(businessId,placeSlug,placePayload){
 const urls=[placePayload.photo,...(placePayload.gallery||[])].filter(Boolean);
 let original=[];
 if(placeSlug){const prev=getRow.get(placeSlug);if(prev)original=[prev.cover,...JSON.parse(prev.gallery_json)];}
 for(const url of urls){if(original.includes(url))continue;
   const item=db.prepare('SELECT business_id FROM business_media WHERE filename=?').get(path.basename(url));
   if(!item||item.business_id!==businessId)fail(403,'Upload your own place photos before submitting');
 }
}
function normalizeBusinessPlace(businessId,placeSlug,payload,{forSubmission=false}={}){
 if(!payload||typeof payload!=='object'||Array.isArray(payload))fail(400,'Invalid place data');
 // Business owners never select Published or Featured. Only moderation does.
 const normalized=normalize({...payload,featured:false,status:'draft'});
 businessMediaAllowed(businessId,placeSlug,{photo:normalized.cover,gallery:normalized.gallery});
 if(forSubmission&&(normalized.lat===null||normalized.lon===null||!normalized.cover))fail(400,'Add a real cover photo and coordinates before submitting');
 return {...payload,status:'draft',featured:false,photo:normalized.cover,gallery:normalized.gallery};
}

function claimPlaceSnapshot(point){
 const kinds={n:'node',w:'way',r:'relation'};
 return {
   en:(point.en||point.th).slice(0,120),th:point.th.slice(0,120),
   locEn:point.locEn||point.locTh||'Thailand',locTh:point.locTh||point.locEn||'ประเทศไทย',
   category:point.category,region:REGIONS.has(point.region)?point.region:'central',lat:point.lat,lon:point.lon,
   contactPhone:point.phone.slice(0,40),contactWebsite:point.website.slice(0,300),
   province:point.province,sourceUrl:'https://www.openstreetmap.org/'+kinds[point.id[4]]+'/'+point.id.slice(5)
 };
}

function checkSubmissionAccess(business,action,placeSlug){
 if(!['create','edit','claim'].includes(action))fail(400,'Invalid submission type');
 if(action==='create'){if(placeSlug)fail(400,'New place cannot have a place ID');return null;}
 if(!/^[a-z0-9-]{1,65}$/.test(placeSlug||''))fail(400,'Choose a valid place');
 const record=getRow.get(placeSlug);
 if(!record&&action==='claim'&&osmPlaces.ID_PATTERN.test(placeSlug)){
   const point=osmPlaces.getByIds(DATA,[placeSlug])?.[0];
   if(point)return {osmPoint:point};
 }
 const place=publishedPlace(placeSlug);
 const link=db.prepare('SELECT business_id FROM place_owners WHERE place_slug=?').get(placeSlug);
 if(action==='edit'&&link?.business_id!==business.id)fail(403,'Only the verified owner can propose an edit');
 if(action==='claim'&&link)fail(409,'This place is already managed by a business');
 return place;
}
function validateSubmission(business,row,forSubmission=false){
 const place=checkSubmissionAccess(business,row.action,row.place_slug);
 if(row.action==='claim'){
   const statement=validString(row.evidence,2000,'Ownership evidence',{required:forSubmission});
   if(forSubmission&&statement.length<40)fail(400,'Explain your ownership with at least 40 characters of verifiable details');
   return {evidence:statement,place};
 }
 const payload=normalizeBusinessPlace(business.id,row.action==='edit'?row.place_slug:null,JSON.parse(row.payload_json),{forSubmission});
 return {payload,place};
}
function approveSubmission(row,adminNote){
 const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(row.business_id);
 if(!business||business.status!=='approved')fail(409,'Business must be approved first');
 const {payload,place}=validateSubmission(business,row,true);
 const t=new Date().toISOString();
 db.exec('BEGIN IMMEDIATE');try{
   if(row.action==='create'){
     const p=normalize({...payload,status:'published',featured:false});
     const newPlace=saveNew(p);
     db.prepare('INSERT INTO place_owners(place_slug,business_id,attached_at) VALUES(?,?,?)').run(newPlace.id,business.id,t);
     db.prepare("UPDATE business_submissions SET place_slug=? WHERE id=?").run(newPlace.id,row.id);
   }else if(row.action==='edit'){
     const current=getRow.get(row.place_slug);
     if(!current||current.updated_at!==row.base_updated_at)fail(409,'Place changed after submission; please request an updated proposal');
     const p=normalize({...payload,status:'published',featured:!!current.featured});
     saveExisting(row.place_slug,p);
   }else if(row.action==='claim'){
     if(!place||db.prepare('SELECT 1 FROM place_owners WHERE place_slug=?').get(row.place_slug))fail(409,'Place already claimed or removed');
     if(place.osmPoint){
       const snapshot=claimPlaceSnapshot(place.osmPoint);
       const p=normalize({...snapshot,status:'published'},{allowMissingCover:true});
       saveNew({...p,provinceCode:snapshot.province,sourceUrl:snapshot.sourceUrl},row.place_slug);
     }
     db.prepare('INSERT INTO place_owners(place_slug,business_id,attached_at) VALUES(?,?,?)').run(row.place_slug,business.id,t);
   }
   db.prepare("UPDATE business_submissions SET status='approved',admin_note=?,reviewed_at=?,updated_at=? WHERE id=? AND status='pending'").run(adminNote,t,t,row.id);
   db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function ownerPlaces(businessId){return db.prepare('SELECT p.* FROM places p JOIN place_owners o ON o.place_slug=p.slug WHERE o.business_id=? ORDER BY p.updated_at DESC').all(businessId).map(x=>rowToPlace(x,true));}
// Tommy: SME shop pages — table, checks and routes live in backend/shop-pages.js
const shopPages=makeShopPages({db,fail,audit,getRow,rowToPlace});
function uploadImage(body){return uploadImageTo(body);}
function slugFor(name){const base=name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,46)||'place';let s=base;while(getRow.get(s))s=base+'-'+crypto.randomBytes(3).toString('hex');return s;}
function saveNew(p,slug=slugFor(p.name_en)){const t=new Date().toISOString();
  db.prepare('INSERT INTO places(slug,name_en,name_th,location_en,location_th,category,region,lat,lon,visit,description_en,description_th,cover,gallery_json,featured,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(slug,p.name_en,p.name_th,p.location_en,p.location_th,p.category,p.region,p.lat,p.lon,p.visit,p.description_en,p.description_th,p.cover,JSON.stringify(p.gallery),p.featured,p.status,t,t);
  db.prepare('UPDATE places SET price_from=?,price_currency=?,is_sme=?,sme_type=?,spotlight_badge=?,local_story_th=?,local_story_en=?,contact_phone=?,contact_website=?,contact_line=?,opening_hours_json=?,google_place_id=?,is_sponsored=?,province_code=COALESCE(?,province_code),checked_on=COALESCE(?,checked_on),source_url=COALESCE(?,source_url) WHERE slug=?')
    .run(p.price_from,p.price_currency,p.is_sme,p.sme_type,p.spotlight_badge,p.local_story_th,p.local_story_en,p.contact_phone,p.contact_website,p.contact_line,p.opening_hours_json,p.google_place_id,p.is_sponsored,p.provinceCode??null,p.checkedOn??null,p.sourceUrl??null,slug);
  return rowToPlace(getRow.get(slug),true);
}
function saveExisting(slug,p){const result=db.prepare('UPDATE places SET name_en=?,name_th=?,location_en=?,location_th=?,category=?,region=?,lat=?,lon=?,visit=?,description_en=?,description_th=?,cover=?,gallery_json=?,featured=?,status=?,updated_at=? WHERE slug=?')
 .run(p.name_en,p.name_th,p.location_en,p.location_th,p.category,p.region,p.lat,p.lon,p.visit,p.description_en,p.description_th,p.cover,JSON.stringify(p.gallery),p.featured,p.status,new Date().toISOString(),slug);
 if(!result.changes)fail(404,'Place not found');
 db.prepare('UPDATE places SET price_from=?,price_currency=?,is_sme=?,sme_type=?,spotlight_badge=?,local_story_th=?,local_story_en=?,contact_phone=?,contact_website=?,contact_line=?,opening_hours_json=?,google_place_id=?,is_sponsored=?,province_code=COALESCE(?,province_code),checked_on=COALESCE(?,checked_on),source_url=COALESCE(?,source_url) WHERE slug=?')
   .run(p.price_from,p.price_currency,p.is_sme,p.sme_type,p.spotlight_badge,p.local_story_th,p.local_story_en,p.contact_phone,p.contact_website,p.contact_line,p.opening_hours_json,p.google_place_id,p.is_sponsored,p.provinceCode??null,p.checkedOn??null,p.sourceUrl??null,slug);
 return rowToPlace(getRow.get(slug),true);
}
function storeAdminPlace(req,body,prev){
  const normalized=normalizeAdminPlace(body,prev);
  db.exec('BEGIN');
  try{
    const place=prev?saveExisting(prev.slug,normalized):saveNew(normalized);
    auditAdmin(req,prev?'place.update':'place.create','place',place.id,{
      ...(prev?{before:placeAuditSummary(prev)}:{}),
      after:placeAuditSummary(getRow.get(place.id))
    });
    db.exec('COMMIT');
    return place;
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}
const guidePlaces = new Map(chiangMai.places.map(place => [place.id, place]));
const guides = new Map(chiangMai.guides.map(guide => [guide.id, guide]));
if(addedProvinceColumn){
  const setPilotProvince=db.prepare("UPDATE places SET province_code='TH-50' WHERE slug=? AND province_code=''");
  for(const id of guidePlaces.keys())setPilotProvince.run(id);
}

function seedChiangMaiGuides(){
  db.exec('BEGIN');
  try{
    for(const place of guidePlaces.values()){
      const existing=getRow.get(place.id);
      if(existing){
        if(place.checkedOn&&existing.checked_on===chiangMai.checkedOn&&existing.created_at===existing.updated_at){
          db.prepare(`UPDATE places SET price_from=COALESCE(price_from,?), source_url=?,checked_on=?,
            opening_hours_json=CASE WHEN ? THEN ? ELSE opening_hours_json END WHERE slug=?`)
            .run(place.priceFrom??null,place.source,place.checkedOn,Number(!!place.temporarilyClosed),
              JSON.stringify(place.openingHours||{}),place.id);
        }
        continue;
      }
      const record=normalize({
        ...place, locTh:'เมืองเชียงใหม่', locEn:'Chiang Mai', region:'north',
        visit:place.visitMinutes+' minutes', status:'published'
      },{allowMissingCover:true});
      record.provinceCode='TH-50';
      record.sourceUrl=place.source||'';
      record.checkedOn=place.source?(place.checkedOn||chiangMai.checkedOn):'';
      saveNew(record,place.id);
    }
    db.exec('COMMIT');
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}
const previewAccounts=rolePreview.provision({
  db, enabled:previewEnabled, publicMode:deployment.publicMode, passwordHash:pwHash,
  setupOwner(userId,now){
    const businessId=crypto.randomUUID();
    db.prepare("INSERT INTO businesses(id,owner_id,name,type,contact_email,status,created_at,updated_at) VALUES(?,?,?,?,?,'approved',?,?)")
      .run(businessId,userId,'ร้านทดสอบ GoAround','food','owner@preview.example',now,now);
    const record=normalize({
      en:'GoAround preview shop',th:'ร้านทดสอบ GoAround',locEn:'Chiang Mai',locTh:'เชียงใหม่',
      region:'north',category:'food',lat:18.79,lon:98.985,storyTh:'ข้อมูลร้านสำหรับทดลองขั้นตอนของเจ้าของร้านและแอดมิน',
      isSme:true,status:'draft'
    });
    record.provinceCode='TH-50';
    const place=saveNew(record,'preview-shop');
    db.prepare('INSERT INTO place_owners(place_slug,business_id,attached_at) VALUES(?,?,?)').run(place.id,businessId,now);
  }
});
function canViewPreview(req){
  return !!previewAccounts&&!deployment.publicMode&&googleAuth.isLocalRequest(req);
}
if(process.env.UNFOLD_SEED_CHIANG_MAI==='1')seedChiangMaiGuides();

function guidePlacesFor(guide){
  const places=guide.stops.map(id=>getRow.get(id));
  return places.every(place=>place?.status==='published')?places:null;
}

function guideSummary(guide){
  const rows=guidePlacesFor(guide);
  if(!rows)return null;
  const places=rows.map(row=>rowToPlace(row));
  const durationDays=1;
  const {legs}=TravalRoute.estimate(places,guide.mode);
  const costs=TravalCost.estimateBudget({days:durationDays,travelers:1,vehicles:1,travelMode:guide.mode,legs,places});
  return {...guide,durationDays,province:'TH-50',destinationTh:'เชียงใหม่',
    stopNames:places.map(place=>place.th||place.en),budgetPerPerson:TravalCost.budgetSummary(null,costs).perPerson};
}

function publicGuide(guide,date){
  const places=guidePlacesFor(guide);
  if(!places)return null;
  const stops=places.map((row,i)=>{
    const source=guidePlaces.get(guide.stops[i]);
    const place=rowToPlace(row);
    const admissionNote=place.priceFrom=== (source.priceFrom??null) ? source.admissionNote : undefined;
    return {...place,source:place.sourceUrl||source.source,admissionNote,visitMinutes:visitSchedule.visitDuration(place)};
  });
  const legs=guide.legMinutes.map(travelMinutes=>({travelMinutes}));
  const schedule=visitSchedule.scheduleStops(stops,legs,{date,start:guide.start,breakAfter:guide.breakAfter});
  return {...guide,stops,schedule,date,available:guide.days.includes(visitSchedule.weekday(date)),checkedOn:chiangMai.checkedOn};
}

function guideDate(raw){
  if(raw){
    const date=visitSchedule.dateISO(raw);
    if(!date)fail(400,'Invalid travel date');
    return date;
  }
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}

function provincePool(province,curated,requested,travelMode,interests){
  const provinceName=province.en.toLowerCase();
  const team=curated.filter(row=>{
    if(row.province_code)return row.province_code===province.id;
    const inBounds=row.lat>=province.south-0.06&&row.lat<=province.north+0.06&&row.lon>=province.west-0.06&&row.lon<=province.east+0.06;
    const locations=row.location_en.toLowerCase().split(',').map(s=>s.trim().replace(/ province$/,''));
    return inBounds&&(locations.includes(provinceName)||row.location_th.includes(province.th));
  });
  const requestedOsm=(osmPlaces.getByIds(DATA,requested.filter(id=>osmPlaces.ID_PATTERN.test(id)))||[])
    .filter(point=>point.province===province.id);
  const anchor=requestedOsm[0]||team.find(row=>requested.includes(row.slug))||team[0]||
    {lat:(province.south+province.north)/2,lon:(province.west+province.east)/2};
  const candidates=osmPlaces.provinceCandidates(DATA,province.id,anchor,interests.includes('stay'));
  const origin=requestedOsm[0]||team[0]||candidates[0];
  const radius=travelMode==='walking'?5:45;
  const nearby=origin?candidates.filter(point=>kmBetween(origin.lat,origin.lon,point.lat,point.lon)<=radius):[];
  const deduplicated=new Map([...requestedOsm,...nearby].map(point=>[point.id,point]));
  const teamNames=new Set(team.flatMap(row=>[row.name_en.toLowerCase(),row.name_th]));
  const mapRows=[...deduplicated.values()].filter(p=>requested.includes(p.id)||(!teamNames.has(p.en.toLowerCase())&&!teamNames.has(p.th))).map(point=>({
    slug:point.id, lat:point.lat, lon:point.lon, category:point.category, mapPoint:point
  }));
  return {pool:[...team,...mapRows],team};
}

function planPlace(row){
  if(!row.mapPoint)return rowToPlace(row);
  return {...row.mapPoint,visitMinutes:row.category==='nature'?60:45};
}

function generateAiTripPlan(params){
  // Tommy: the planner sends ids like 'chiang-mai' / 'mae-hong-son' — match them against 'Chiang Mai' etc.
  const destinationKey=String(params.destination||'').trim();
  const provinceCode=destinationKey.toUpperCase();
  const province=osmPlaces.PROVINCE_PATTERN.test(provinceCode)?
    osmPlaces.listProvinces(DATA).provinces.find(p=>p.id===provinceCode):null;
  const destination=destinationKey.toLowerCase().replace(/[-_]+/g,' ');
  const days=Math.max(1,Math.min(7,Math.floor(Number(params.days)||1)));
  const startDate=visitSchedule.dateISO(params.startDate);
  if(params.startDate&&!startDate)fail(400,'Invalid departure date');
  const travelMode=['driving','walking','transit','taxi'].includes(params.travelMode)?params.travelMode:'driving';
  const pace=params.pace||'moderate';
  const hoursPerDay=pace==='relaxed'?5:pace==='packed'?9:7;
  const travelers=Math.max(1,Math.min(20,Math.trunc(Number(params.travelers))||1));
  const vehicles=travelMode==='driving'?Math.max(1,Math.min(travelers,Math.trunc(Number(params.vehicles))||1)):1;
   const budget=TravalCost.budgetAmount(params.budget);
  const style=typeof params.style==='string'?params.style.toLowerCase():'';
  const interests=Array.isArray(params.interests)?params.interests.map(i=>String(i).toLowerCase()):
    style==='cafe'?['cafe']:CATEGORIES.has(style)?[style]:[];
  const mustVisit=Array.isArray(params.mustVisit)?[...new Set(params.mustVisit.filter(id=>typeof id==='string'))].slice(0,30):[];
  const includeSme=params.includeSme!==false;
  const query=String(params.query||'').trim();

  if(params.userLat!=null&&params.userLon!=null&&(/(เดิน|walk|รอบตัว|around|ใกล้ฉัน|10 นาที)/i.test(query))){
    const lat=Number(params.userLat),lon=Number(params.userLon);
    const nearby=getPublic.all().filter(p=>p.lat!==null&&p.lon!==null)
      .map(p=>({place:rowToPlace(p),dist:kmBetween(lat,lon,p.lat,p.lon)}))
      .filter(x=>x.dist<=1.5)
      .sort((a,b)=>{
        if(a.place.isSme&&!b.place.isSme)return -1;
        if(!a.place.isSme&&b.place.isSme)return 1;
        return a.dist-b.dist;
      })
      .slice(0,8);
    const walkingPlaces=nearby.map(x=>({
      ...x.place,
      walkingDistanceMeters:Math.round(x.dist*1000),
      estimatedWalkMinutes:Math.max(1,Math.round((x.dist/4.5)*60))
    }));
    return {
      type:'quick_walk_recommendations',
      query,
      userLocation:{lat,lon},
      places:walkingPlaces,
      count:walkingPlaces.length,
      aiSummary:walkingPlaces.length?`พบ ${walkingPlaces.length} ร้านและสถานที่ในระยะเดิน 10-15 นาที โดยมีร้าน SME ท้องถิ่นเด่น เช่น ${walkingPlaces.filter(p=>p.isSme).map(p=>p.th||p.en).slice(0,3).join(', ')||walkingPlaces[0].th}`:'ไม่พบสถานที่ในระยะเดิน 15 นาทีจากพิกัดนี้ ลองค้นหาด้วยยานพาหนะ'
    };
  }

  const allPub=getPublic.all().filter(p=>!['shop','fuel'].includes(p.category)||mustVisit.includes(p.slug));
  let pool=allPub;
  let recommendationPool=allPub;
  let poolNote=''; // Tommy: told to the traveler when the plan had to look outside the destination
  // Tommy: also match the Thai name the page shows ('กรุงเทพมหานคร' → 'กรุงเทพ…'), first word only
  const destName=(typeof params.destinationName==='string'?params.destinationName:'').trim().toLowerCase().replace(/มหานคร$/,'').split(/\s+/)[0]||'';
  if(province){
    const scoped=provincePool(province,allPub,mustVisit,travelMode,interests);
    pool=scoped.pool;
    recommendationPool=scoped.team;
    if(mustVisit.some(id=>!pool.some(place=>place.slug===id)))poolNote='ข้ามจุดที่เลือกซึ่งอยู่นอกจังหวัดหรือไม่มีข้อมูล';
  }else if(osmPlaces.PROVINCE_PATTERN.test(provinceCode)){
    pool=[];
    poolNote='ยังไม่มีข้อมูลจังหวัดนี้ในฐานแผนที่';
  }else if(destination&&destination!=='all'){
    // Tommy: whole words for English ('nan' must not match 'Ao Nang'); Thai has no spaces, so Thai stays "contains"
    const word=new RegExp(`(^|[^a-z])${destination.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}($|[^a-z])`,'i');
    const matched=allPub.filter(p=>
      p.region.toLowerCase()===destination||
      word.test(p.location_en)||
      p.location_th.toLowerCase().includes(destination)||
      word.test(p.name_en)||
      p.name_th.toLowerCase().includes(destination)||
      (destName.length>=2&&p.location_th.toLowerCase().includes(destName))
    );
    if(matched.length>=3)pool=matched;
    else if(matched.length){
      // Tommy (2026-11-06): few places there → add the nearest others (within 150 km of them), not the whole
      // country (before: a "Bangkok" plan went through Phuket, Samui and Chiang Mai).
      const pts=matched.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));
      const cLat=pts.reduce((n,p)=>n+p.lat,0)/(pts.length||1),cLon=pts.reduce((n,p)=>n+p.lon,0)/(pts.length||1);
      const near=pts.length?allPub.filter(p=>!matched.includes(p)&&Number.isFinite(p.lat)&&Number.isFinite(p.lon))
        .map(p=>[p,kmBetween(cLat,cLon,p.lat,p.lon)]).filter(([,d])=>d<=150).sort((a,b)=>a[1]-b[1]).map(([p])=>p):[];
      pool=[...matched,...near];
      poolNote=near.length?`มีสถานที่ในปลายทางนี้ ${matched.length} แห่ง จึงเพิ่มสถานที่ใกล้เคียง (ไม่เกิน 150 กม.) อีก ${near.length} แห่ง`:`มีสถานที่ในปลายทางนี้เพียง ${matched.length} แห่ง`;
    } else {
      pool=[];
      poolNote='ยังไม่มีสถานที่ในปลายทางนี้ในระบบ ลองเลือกปลายทางอื่น';
    }
  }
  // Tommy: places the user picked in the app join the plan even when they are outside the chosen destination
  if(!osmPlaces.PROVINCE_PATTERN.test(provinceCode)){
    for(const id of mustVisit){const row=allPub.find(p=>p.slug===id);if(row&&!pool.includes(row))pool=[...pool,row];}
  }
  const tripWeekdays=Array.from({length:days},(_,i)=>visitSchedule.weekday(visitSchedule.addDays(startDate,i)));
  const byDate=pool.filter(row=>{
    if(mustVisit.includes(row.slug))return true;
    const hours=planPlace(row).openingHours;
    const weekdays=startDate?tripWeekdays:[0,1,2,3,4,5,6];
    return weekdays.some(day=>visitSchedule.windowsFor(hours,day)?.length!==0);
  });
  if(byDate.length!==pool.length)poolNote=(poolNote?poolNote+' · ':'')+'ข้ามสถานที่ที่ปิดทุกวันในช่วงที่เลือก';
  const scored=byDate.map(p=>{
    let score=0;
    if(mustVisit.includes(p.slug))score+=1000;
    if(interests.includes(p.category)||(interests.includes('cafe')&&
      (p.mapPoint?.kind==='cafe'||/cafe|café|coffee|คาเฟ่|กาแฟ/i.test([p.name_th,p.name_en,p.sme_type].join(' ')))))score+=24;
    if(includeSme&&p.is_sme)score+=8;
    if(p.featured)score+=5;
    if(p.spotlight_badge)score+=6;
    if(p.cover)score+=3;
    if(p.price_from!=null)score+=2;
    if(province&&!p.mapPoint)score+=20;
    return {place:p,score};
  });
  scored.sort((a,b)=>b.score-a.score);

  const targetPerDay=pace==='relaxed'?3:pace==='packed'?5:4;
  // Tommy: places the user picked (mustVisit) are always kept, even past the per-day target
  const totalTarget=Math.min(30,days*15,scored.length,Math.max(days*targetPerDay,mustVisit.filter(id=>pool.some(p=>p.slug===id)).length));
  const guide=days===1&&(province?.id==='TH-50'||destination==='chiang mai')?guides.get(params.guide):null;
  const guideStops=guide?.stops.map(id=>pool.find(place=>place.slug===id));
  const keepGuide=guideStops?.every(Boolean)&&mustVisit.length===guide.stops.length&&mustVisit.every(id=>guide.stops.includes(id));
  const selectedPlaces=keepGuide?guideStops:scored.slice(0,totalTarget).map(x=>x.place);

  const arranged=keepGuide?[...selectedPlaces]:[];
  const remaining=keepGuide?[]:[...selectedPlaces];
  while(remaining.length){
    if(!arranged.length){arranged.push(remaining.shift());continue;}
    const last=arranged[arranged.length-1];
    let bestIdx=0,bestDist=Infinity;
    for(let i=0;i<remaining.length;i++){
      const d=kmBetween(last.lat,last.lon,remaining[i].lat,remaining[i].lon);
      if(d<bestDist){bestDist=d;bestIdx=i;}
    }
    arranged.push(remaining.splice(bestIdx,1)[0]);
  }

  const dailyGroups=Array.from({length:days},()=>[]);
  const placesPerDay=Math.ceil(arranged.length/days);
  for(let i=0;i<arranged.length;i++){
    const dayIndex=Math.min(days-1,Math.floor(i/placesPerDay));
    const place=arranged[i];
    const hours=planPlace(place).openingHours;
    const available=tripWeekdays.findIndex((day,index)=>index>=dayIndex&&visitSchedule.windowsFor(hours,day)?.length!==0);
    const earlier=tripWeekdays.findIndex((day,index)=>index<dayIndex&&visitSchedule.windowsFor(hours,day)?.length!==0);
    dailyGroups[available>=0?available:earlier>=0?earlier:dayIndex].push(place);
  }

  let totalKm=0;
  const allLegs=[]; // Tommy: every leg of every day, priced with TravalCost below
  const dailyItinerary=[];
  const allSuggestedSme=[];
  const usedSlugs=new Set(arranged.map(p=>p.slug));

  dailyGroups.forEach((dayPlaces,idx)=>{
    // Tommy: road estimate per leg (straight line x detour, same numbers as the pages' fallback); the planner page
    // then swaps in real road distances from POST /api/routes. Each leg also gets its own taxi fare (meter restarts).
    const dayRoute=dayPlaces.length>1?TravalRoute.estimate(dayPlaces,travelMode==='taxi'?'driving':travelMode):{legs:[],distanceKm:0,travelMinutes:0};
    const dayKm=dayRoute.distanceKm;
    totalKm+=dayKm;
    allLegs.push(...dayRoute.legs);

    const daySmeRecs=[];
    if(includeSme&&dayPlaces.length>0){
      const candidates=recommendationPool.filter(p=>p.is_sme===1&&!usedSlugs.has(p.slug)&&p.lat!=null&&p.lon!=null);
      for(const sme of candidates){
        let minDetour=Infinity,nearStop=null;
        for(const wp of dayPlaces){
          const d=kmBetween(wp.lat,wp.lon,sme.lat,sme.lon);
          if(d<minDetour){minDetour=d;nearStop=wp;}
        }
        if(minDetour<=15){
          daySmeRecs.push({
            place:rowToPlace(sme),
            nearestStopId:nearStop.slug,
            nearestStopName:nearStop.name_th||nearStop.name_en,
            detourKm:Math.round(minDetour*10)/10,
            estimatedDetourMin:Math.max(3,Math.round((minDetour/30)*60))
          });
        }
      }
      daySmeRecs.sort((a,b)=>a.detourKm-b.detourKm);
    }
    const topDaySme=daySmeRecs.slice(0,2);
    topDaySme.forEach(s=>allSuggestedSme.push(s));
    const places=dayPlaces.map(planPlace);
    const date=visitSchedule.addDays(startDate,idx);
    const schedule=visitSchedule.scheduleStops(places,dayRoute.legs,{date,latest:540+hoursPerDay*60});
    dailyItinerary.push({
      day:idx+1,
      date,
      places,
      schedule,
      distanceKm:Math.round(dayKm*10)/10,
      estimatedDriveMinutes:Math.round(dayRoute.travelMinutes),
      legs:dayRoute.legs, // Tommy: [{distanceKm, travelMinutes}] between consecutive places
      smeRecommendations:topDaySme
    });
  });

  const budgetBreakdown=TravalCost.estimateBudget({days,travelers,vehicles,travelMode,legs:allLegs,
    places:dailyItinerary.flatMap(day=>day.places)});
  const {estimated:totalEstimated}=TravalCost.budgetSummary(budget,budgetBreakdown,travelers);
  budgetBreakdown.totalEstimated=totalEstimated;

  // Tommy: show the destination's name as the page shows it (e.g. 'เชียงใหม่'), not the internal id 'chiang mai'
  const destinationName=typeof params.destinationName==='string'?params.destinationName.trim().slice(0,40):'';
  const titleDest=province?.th||destinationName||(destination&&destination!=='all'?destination:(arranged[0]?.location_th||'กรุงเทพและปริมณฑล'));
  const tripTitle=keepGuide?guide.th:`ทริปเที่ยว${titleDest} ${days} วัน (${pace==='relaxed'?'สไตล์ชิลๆ':pace==='packed'?'จัดเต็มทุกจุด':'ครบเครื่อง'})`;
  const interestText=interests.length?`เน้น${interests.join(', ')}`:'' ;
   const aiSummary=`จัดแผนการเดินทาง ${days} วัน ${interestText} รวมระยะทางประมาณ ${Math.round(totalKm*10)/10} กม. จัดกลุ่มสถานที่ใกล้กันในแต่ละวันเพื่อประหยัดเวลาเดินทาง พร้อมแนะนำร้าน Local SME ${allSuggestedSme.length} แห่งระหว่างเส้นทาง ค่าใช้จ่ายประมาณการรวม ${totalEstimated.toLocaleString()} บาท${budget!==null?(budget>=totalEstimated?` (อยู่ในงบประมาณ ${budget.toLocaleString()} บาทที่ตั้งไว้)`:` (เกินจากงบที่ตั้งไว้ แนะนำปรับเปลี่ยนที่พักหรือลดมื้อพิเศษ)`):''}`;

  return {
    type:'auto_trip_plan',
    title:tripTitle,
    days,
    startDate,
    ...(province?{province:province.id}:{}),
    travelMode,
    hoursPerDay,
    travelers,
    vehicles,
     budget,
    totalDistanceKm:Math.round(totalKm*10)/10,
    dailyItinerary,
    groups:dailyGroups.map(g=>g.map(p=>p.slug)),
    suggestedSmeStops:allSuggestedSme,
    budgetBreakdown,
     budgetStatus:budget===null?'not_specified':budget>=totalEstimated?'within_budget':'exceeds_budget',
    aiSummary,
    note:[poolNote,arranged.some(place=>place.mapPoint)?'แผนจาก OpenStreetMap ควรเช็กเวลาเปิดและสภาพเส้นทางก่อนเดินทาง':''].filter(Boolean).join(' · ')
  };
}
const CAMPAIGN_LIVE=`
c.status='published'
      AND (c.start_date IS NULL OR c.start_date='' OR CASE WHEN length(c.start_date)=10
        THEN c.start_date<=? ELSE julianday(c.start_date)<=julianday(?) END)
      AND (c.end_date IS NULL OR c.end_date='' OR CASE WHEN length(c.end_date)=10
        THEN c.end_date>=? ELSE julianday(c.end_date)>=julianday(?) END)
      AND (c.target_place_slug IS NULL OR c.target_place_slug='' OR EXISTS (
        SELECT 1 FROM places p WHERE p.slug=c.target_place_slug AND p.status='published'
      ))`;

function campaignTiming(){
  const now=Date.now();
  const at=new Date(now).toISOString();
  const day=new Date(now+7*3600000).toISOString().slice(0,10);
  return {at,timing:[day,at,day,at]};
}

function campaignDate(value,label){
  const text=validString(value,30,label);
  if(!text)return null;
  if(visitSchedule.dateISO(text))return text;
  if(!/^\d{4}-\d{2}-\d{2}T/.test(text)||!visitSchedule.dateISO(text.slice(0,10)))fail(400,'Invalid '+label);
  const point=Date.parse(text);
  if(!Number.isFinite(point))fail(400,'Invalid '+label);
  return new Date(point).toISOString();
}

function campaignInput(body){
  const title=validString(body?.title,150,'Title',{required:true});
  const subtitle=validString(body?.subtitle,250,'Subtitle');
  const bannerUrl=validString(body?.bannerUrl??body?.banner_url??body?.imageUrl,256,'Banner URL');
  const targetPlaceSlug=validString(body?.targetPlaceSlug??body?.targetSlug,65,'Place Slug')||null;
  if(targetPlaceSlug&&!getRow.get(targetPlaceSlug))fail(400,'ไม่พบสถานที่เป้าหมาย');
  const targetUrl=validString(body?.targetUrl??body?.target_url,300,'Target URL');
  const category=validString(body?.category,30,'Category');
  const region=validString(body?.region,30,'Region');
  const badge=validString(body?.badge??body?.badgeText,50,'Badge');
  const startDate=campaignDate(body?.startDate,'Start date');
  const endDate=campaignDate(body?.endDate,'End date');
  if(startDate&&endDate){
    const start=new Date(startDate.length===10?startDate+'T00:00:00+07:00':startDate);
    const end=new Date(endDate.length===10?endDate+'T23:59:59.999+07:00':endDate);
    if(start>end)fail(400,'วันสิ้นสุดต้องอยู่หลังวันเริ่มต้น');
  }
  const status=validString(body?.status||'published',20,'Status');
  if(!['draft','published','expired'].includes(status))fail(400,'Invalid status');
  const priority=Number.isInteger(Number(body?.priority))?Number(body.priority):0;
  return {title,subtitle,bannerUrl,targetPlaceSlug,targetUrl,category,region,badge,startDate,endDate,status,priority};
}

async function api(req,res,u){
  const method=req.method,route=u.pathname;
  if(/^\/api\/(?:admin\/|business\/)?promotions(?:\/|$)/.test(route)){
    const result=await promotions.handle(req,res,route,method,u.searchParams,{reply,fail,checkOrigin,jsonBody,validString,requireBusiness,requireAdmin,auditAdmin});
    if(result===null)fail(404,'Unknown promotion route');
    return;
  }
  if(method==='GET'&&route==='/api/guides'){
    const list=[...guides.values()].map(guideSummary).filter(Boolean);
    return reply(res,200,{guides:list,checkedOn:chiangMai.checkedOn});
  }
  const guideMatch=route.match(/^\/api\/guides\/([a-z0-9-]+)$/);
  if(method==='GET'&&guideMatch){
    const guide=guides.get(guideMatch[1]);
    const result=guide&&publicGuide(guide,guideDate(u.searchParams.get('date')));
    if(!result)fail(404,'Guide not published');
    return reply(res,200,{guide:result});
  }
  if(route==='/api/local-preview/accounts'&&method==='GET'){
    if(!canViewPreview(req))fail(404,'Not found');
    return reply(res,200,{accounts:previewAccounts});
  }
  if(route==='/api/health'&&method==='GET')return reply(res,200,{ok:true,version:'2.7.0',storage:'SQLite',published:db.prepare("SELECT count(*) AS n FROM places WHERE status='published'").get().n});
  if(route==='/api/places'&&method==='GET'){
    let places=getPublic.all();
    const cat=u.searchParams.get('category');
    const reg=u.searchParams.get('region');
    const sme=u.searchParams.get('sme')||u.searchParams.get('isSme');
    const feat=u.searchParams.get('featured');
    const q=(u.searchParams.get('q')||u.searchParams.get('search')||'').trim().toLowerCase();
    if(cat&&cat!=='all') places=places.filter(p=>p.category===cat);
    if(reg&&reg!=='all') places=places.filter(p=>p.region===reg);
    if(sme==='1'||sme==='true') places=places.filter(p=>p.is_sme===1);
    if(feat==='1'||feat==='true') places=places.filter(p=>p.featured===1);
    if(q) places=places.filter(p=>
      (p.name_en&&p.name_en.toLowerCase().includes(q))||
      (p.name_th&&p.name_th.toLowerCase().includes(q))||
      (p.location_en&&p.location_en.toLowerCase().includes(q))||
      (p.location_th&&p.location_th.toLowerCase().includes(q))
    );
    return reply(res,200,{places:places.map(p=>rowToPlace(p)),count:places.length,mode:'live'});
  }
  if(route==='/api/places/nearby'&&method==='GET')return reply(res,200,getNearby(u));
  if(route==='/api/places/sme'&&method==='GET'){
    const type=u.searchParams.get('type')||'all';
    const spotlightOnly=u.searchParams.get('spotlight')==='1';
    const region=u.searchParams.get('region')||'all';
    const list=getPublic.all().filter(p=>p.is_sme===1&&(type==='all'||p.sme_type===type)&&(region==='all'||p.region===region)&&(!spotlightOnly||(p.spotlight_badge&&p.spotlight_badge!==''))).map(p=>rowToPlace(p));
    return reply(res,200,{places:list,count:list.length});
  }
  if(route==='/api/places/spotlight'&&method==='GET'){
    const list=getPublic.all().filter(p=>p.is_sme===1&&p.spotlight_badge&&p.spotlight_badge!=='').map(p=>rowToPlace(p));
    return reply(res,200,{spotlight:list,count:list.length});
  }
  if(route==='/api/safety/reports'&&method==='GET'){
    const rows=db.prepare("SELECT * FROM travel_safety_reports WHERE status='verified' ORDER BY updated_at DESC LIMIT 100").all();
    return reply(res,200,{reports:rows.map(r=>({id:r.id,category:r.category,title:r.title,description:r.description,locationName:r.location_name,lat:r.lat,lon:r.lon,createdAt:r.created_at})),count:rows.length});
  }
  if(route==='/api/trips/recommend-sme'&&method==='POST'){
    const body=await jsonBody(req);
    const rawStops=Array.isArray(body?.stops)?body.stops:Array.isArray(body?.places)?body.places:[];
    const maxDetourKm=Number.isFinite(Number(body?.maxDetourKm))?Math.min(50,Math.max(1,Number(body.maxDetourKm))):15;
    const limit=Number.isFinite(Number(body?.limit))?Math.min(20,Math.max(1,Number(body.limit))):5;
    const waypoints=[];
    const existing=new Set();
    for(const s of rawStops){
      if(typeof s==='string'){
        const p=getRow.get(s);
        if(p&&p.lat!==null&&p.lon!==null){
          waypoints.push({slug:p.slug,name_th:p.name_th,name_en:p.name_en,lat:p.lat,lon:p.lon});
          existing.add(p.slug);
        }
      }else if(s&&typeof s==='object'){
        const id=s.id||s.slug||s.placeId;
        if(id) existing.add(id);
        if(Number.isFinite(Number(s.lat))&&Number.isFinite(Number(s.lon))){
          waypoints.push({slug:id||'stop',name_th:s.name_th||s.th||s.name||'จุดแวะ',name_en:s.name_en||s.en||s.name||'Stop',lat:Number(s.lat),lon:Number(s.lon)});
        }else if(id){
          const p=getRow.get(id);
          if(p&&p.lat!==null&&p.lon!==null){
            waypoints.push({slug:p.slug,name_th:p.name_th,name_en:p.name_en,lat:p.lat,lon:p.lon});
          }
        }
      }
    }
    if(!waypoints.length)return reply(res,200,{recommendations:[],stopovers:[],count:0});
    const smePlaces=getPublic.all().filter(p=>p.is_sme===1&&!existing.has(p.slug)&&p.lat!==null&&p.lon!==null);
    const recs=[];
    for(const sme of smePlaces){
      let minKm=Infinity,closest=null;
      for(const wp of waypoints){
        const d=kmBetween(wp.lat,wp.lon,sme.lat,sme.lon);
        if(d<minKm){minKm=d;closest=wp;}
      }
      if(minKm<=maxDetourKm){
        const estMin=Math.max(2,Math.round((minKm/30)*60));
        recs.push({
          place:rowToPlace(sme),
          nearestStopId:closest.slug,
          nearestStopName:closest.name_th||closest.name_en,
          detourKm:Math.round(minKm*10)/10,
          estimatedDetourMin:estMin
        });
      }
    }
    recs.sort((a,b)=>a.detourKm-b.detourKm);
    const sliced=recs.slice(0,limit);
    return reply(res,200,{recommendations:sliced,stopovers:sliced,count:sliced.length});
  }
  if(route.startsWith('/api/shop-pages')||route.startsWith('/api/business/shop-pages')||route.startsWith('/api/admin/shop-pages')){ // Tommy: SME shop pages
    const done=await shopPages.handle(req,res,route,method,u,{reply,jsonBody,checkOrigin,requireBusiness,requireAdmin,userSession,businessOf,rowToPlace,adminId:req=>requireAdmin(req).id});
    if(done!==false)return;
  }
  { // Tommy: OpenStreetMap places by map area and name search (backend/osm-places.js)
    const out=osmPlaces.handle(DATA,route,method,u.searchParams);if(out)return reply(res,out.status,out.body);
  }
  if(route==='/api/routes'&&method==='POST'){ // Tommy: road distance, time and route line via OSRM (backend/routing.js)
    checkOrigin(req);const b=await jsonBody(req);
    const out=await routing.handleRouteRequest(b,req.socket.remoteAddress);
    return reply(res,out.status,out.body);
  }
  if(route==='/api/trips/estimate-cost'&&method==='GET'){
    const dist=parsedCoord(u.searchParams.get('distanceKm'),'distanceKm',0,5000);
    // Tommy: same maths as the pages (frontend/shared/travel-cost.js). Optional travelMinutes widens the taxi range for traffic.
    const mins=Number(u.searchParams.get('travelMinutes'));
    const taxi=TravalCost.taxiFareRange(dist,Number.isFinite(mins)&&mins>0?mins:dist/20*60);
    const taxiMin=taxi.min,taxiMax=taxi.max;
    const fuelMin=TravalCost.fuelCost(dist),fuelMax=TravalCost.fuelCost(dist,{kmPerLitre:9});
    return reply(res,200,{
      distanceKm:dist,
      currency:'THB',
      taxiFare:{min:taxiMin,max:taxiMax,note:'ประมาณการตามมิเตอร์แท็กซี่เบื้องต้น อาจผันแปรตามสภาพการจราจร'},
      fuelCost:{min:fuelMin,max:fuelMax,note:'ประมาณการค่าน้ำมันรถยนต์ส่วนบุคคล (9–12 กม./ลิตร, 35 บาท/ลิตร)'}
    });
  }
  if(route==='/api/ai/advisor'&&method==='POST'){
    const body=await jsonBody(req).catch(()=>({}));
    const plan=generateAiTripPlan(body);
    return reply(res,200,{plan});
  }
  if(route==='/api/campaigns/events'&&method==='POST'){
    checkOrigin(req);
    const body=await jsonBody(req),id=validString(body?.campaignId,36,'Campaign ID',{required:true});
    if(!['impression','click'].includes(body?.eventType))fail(400,'Invalid campaign event');
    const {at,timing}=campaignTiming();
    db.prepare(`INSERT INTO campaign_events(campaign_id,event_type,created_at)
      SELECT c.id,?,? FROM campaigns c WHERE c.id=? AND (${CAMPAIGN_LIVE})`)
      .run(body.eventType,at,id,...timing);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/campaigns'&&method==='GET'){
    const {timing}=campaignTiming();
    const rows=db.prepare(`SELECT c.* FROM campaigns c WHERE (${CAMPAIGN_LIVE})
      ORDER BY c.priority DESC,c.updated_at DESC,c.id LIMIT 50`).all(...timing);
    return reply(res,200,{campaigns:rows.map(c=>({
      id:c.id,title:c.title,subtitle:c.subtitle,bannerUrl:c.banner_url,
      targetPlaceSlug:c.target_place_slug,targetUrl:c.target_url,
      category:c.category,region:c.region,badge:c.badge,
      startDate:c.start_date,endDate:c.end_date,priority:c.priority
    }))});
  }
  if(route==='/api/analytics/event'&&method==='POST'){
    checkOrigin(req);const b=await jsonBody(req);
    const placeSlug=validString(b?.placeSlug||b?.place_slug||b?.placeId||b?.place_id,65,'Place ID',{required:true});
    const rawEvent=validString(b?.eventType||b?.event_type,30,'Event type',{required:true});
    const eventType=rawEvent==='save'?'favorite':rawEvent==='trip_add'?'add_trip':rawEvent;
    if(!['view','direction','phone','line','website','favorite','add_trip','sme_impression'].includes(eventType))fail(400,'Invalid event type');
    const row=getRow.get(placeSlug);
    const osm=!row&&osmPlaces.ID_PATTERN.test(placeSlug)&&osmPlaces.getByIds(DATA,[placeSlug])?.length===1;
    if(row?.status==='published'||osm){
      const now=new Date().toISOString();
      db.prepare('INSERT INTO place_events(place_slug,event_type,created_at) VALUES(?,?,?)').run(placeSlug,eventType,now);
    }
    return reply(res,200,{ok:true});
  }

  if(/^\/api\/places\/[a-z0-9-]{1,65}$/.test(route)&&method==='GET'){const id=route.slice('/api/places/'.length);const p=getRow.get(id);if(!p||p.status!=='published')fail(404,'Place not found');return reply(res,200,{place:rowToPlace(p)});}
  if(route==='/api/admin/status'&&method==='GET'){
    return reply(res,200,{
      setupRequired:!db.prepare('SELECT id FROM admins WHERE id=1').get(),
      authenticated:!!adminActor(req),
      admin:adminRoles.publicAccount(adminActor(req)),
      isLocal:allowsDemoAuth(req),
      defaultUsername:'admin',
      previewRoles:canViewPreview(req)
    });
  }
  if(route==='/api/admin/reset-local'&&method==='POST'){
    checkOrigin(req);
    if(!allowsDemoAuth(req))fail(403,'Use the command-line admin password reset');
    const newPass='Admin@12345678';
    const salt=crypto.randomBytes(16).toString('hex');
    const hash=pwHash(newPass,salt);
    const existing=db.prepare('SELECT id FROM admins WHERE id=1').get();
    const now=new Date().toISOString();
    if(existing){
      db.prepare('UPDATE admins SET salt=?, password_hash=?, created_at=? WHERE id=1').run(salt,hash,now);
    } else {
      db.prepare('INSERT INTO admins(id,salt,password_hash,created_at) VALUES(1,?,?,?)').run(salt,hash,now);
    }
    db.prepare('DELETE FROM sessions').run();
    adminMfa.clear('1');
    limits.delete(deployment.address(req));
    limits.delete('127.0.0.1');
    limits.delete('local');
    audit('admin','1','admin.reset_local','admin','1',{reason:'Local developer reset requested'});
    return reply(res,200,{ok:true,username:'admin',password:newPass,message:'รีเซ็ตรหัสผ่านสำหรับเครื่องนี้เป็น Admin@12345678 สำเร็จแล้ว'});
  }
  if(route==='/api/admin/setup'&&method==='POST'){
    checkOrigin(req);if(db.prepare('SELECT id FROM admins WHERE id=1').get())fail(409,'Admin already configured');
    const b=await jsonBody(req);if(!b||b.setupToken!==SETUP_TOKEN)fail(403,'Incorrect setup code');
    const pass=validString(b.password,128,'password',{required:true});if(pass.length<12)fail(400,'Password must contain at least 12 characters');
    const salt=crypto.randomBytes(16).toString('hex');db.prepare('INSERT INTO admins(id,salt,password_hash,created_at) VALUES(1,?,?,?)').run(salt,pwHash(pass,salt),new Date().toISOString());
    newSession(res,req);audit('admin','1','admin.setup','admin','1');return reply(res,201,{ok:true});
  }
  if(route==='/api/admin/login'&&method==='POST'){
    checkOrigin(req);if(!attemptAllowed(deployment.address(req)))fail(429,'คุณใส่รหัสผ่านผิดเกินกำหนด หากลืมรหัสผ่าน ให้ใช้ RESET-ADMIN-PASSWORD.cmd');
    const b=await jsonBody(req);
    const username=validString(b?.username??'admin',40,'Username').toLowerCase();
    const pass=validString(b?.password,128,'Password');
    const master=username==='admin';
    const account=master?
      db.prepare('SELECT * FROM admins WHERE id=1').get():
      db.prepare("SELECT * FROM admin_team WHERE username=? AND status='active'").get(username);
    if(master&&!account)fail(409,'Set up the admin first');
    const test=pwHash(pass,account?.salt||'fd3422395c9952cb798dbe407dfc8b33');
    if(!account||!crypto.timingSafeEqual(Buffer.from(test,'hex'),Buffer.from(account.password_hash,'hex'))){
      fail(401,'บัญชีหรือรหัสผ่านไม่ถูกต้อง');
    }
    const actor=master?masterAdmin:account;
    if(adminMfa.isEnabled(actor.id)){
      const code=validString(b?.mfaCode,20,'Authenticator or recovery code');
      if(!code||!adminMfa.consume(actor.id,pass,code))fail(401,'กรอกรหัสจากแอป Authenticator หรือรหัสกู้คืนที่ยังไม่ได้ใช้');
    }
    limits.delete(deployment.address(req));
    newSession(res,req,master?null:account.id);
    audit('admin',actor.id,'admin.login','admin',actor.id);
    return reply(res,200,{ok:true,admin:adminRoles.publicAccount(actor)});
  }
  if(route==='/api/admin/security/mfa'&&['GET','POST'].includes(method)){
    const actor=adminActor(req);
    if(!actor)fail(401,'Sign in as an admin first');
    const isPreview=!!previewAccounts?.some(account=>account.kind==='admin'&&account.username===actor.username);
    const enabled=adminMfa.isEnabled(actor.id);
    if(method==='GET')return reply(res,200,{enabled,preview:isPreview});
    checkOrigin(req);
    if(isPreview)fail(403,'Preview accounts keep one-click sign-in');
    if(!attemptAllowed('admin-mfa:'+deployment.address(req)))fail(429,'ลองใหม่อีกครั้งภายหลัง');
    const body=await jsonBody(req);
    const password=validString(body?.password,128,'Password',{required:true});
    const account=actor.id==='1'?db.prepare('SELECT salt,password_hash FROM admins WHERE id=1').get():
      db.prepare('SELECT salt,password_hash FROM admin_team WHERE id=?').get(actor.id);
    if(!account||!crypto.timingSafeEqual(Buffer.from(pwHash(password,account.salt),'hex'),Buffer.from(account.password_hash,'hex')))fail(401,'รหัสผ่านไม่ถูกต้อง');
    if(body.action==='begin'){
      if(enabled)fail(409,'ปิดการยืนยันปัจจุบันก่อนตั้งค่าใหม่');
      return reply(res,201,{secret:adminMfa.begin(actor.id,password),username:actor.username});
    }
    const code=validString(body?.code,20,'Code',{required:true});
    if(body.action==='enable'){
      if(enabled)fail(409,'เปิดใช้การยืนยันแล้ว');
      const recoveryCodes=adminMfa.enable(actor.id,password,code);
      if(!recoveryCodes)fail(400,'รหัสไม่ถูกต้องหรือการตั้งค่าหมดอายุ');
      revokeAdminSessions(actor.id);
      newSession(res,req,actor.id==='1'?null:actor.id);
      limits.delete('admin-mfa:'+deployment.address(req));
      audit('admin',actor.id,'admin.mfa_enabled','admin',actor.id);
      return reply(res,200,{enabled:true,recoveryCodes});
    }
    if(body.action==='disable'){
      if(!enabled||!adminMfa.consume(actor.id,password,code))fail(401,'รหัสยืนยันไม่ถูกต้อง');
      adminMfa.clear(actor.id);
      revokeAdminSessions(actor.id);
      newSession(res,req,actor.id==='1'?null:actor.id);
      limits.delete('admin-mfa:'+deployment.address(req));
      audit('admin',actor.id,'admin.mfa_disabled','admin',actor.id);
      return reply(res,200,{enabled:false});
    }
    fail(400,'Invalid two-step verification action');
  }
  if(route==='/api/admin/logout'&&method==='POST'){
    checkOrigin(req);const token=tokenOf(req);if(token)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));res.setHeader('Set-Cookie',cookieFor('',req));return reply(res,200,{ok:true});
  }
  // Public, moderated community reviews. Pending/rejected content is not public.
  const publicReview=/^\/api\/places\/([a-z0-9-]{1,65})\/reviews$/.exec(route);
  if(publicReview&&method==='GET'){publishedPlace(publicReview[1]);const list=pickReviews.all(publicReview[1]).map(r=>reviewPublic(r));return reply(res,200,{reviews:list,count:list.length});}
  if(route==='/api/auth/config'&&method==='GET')return reply(res,200,{
    emailDelivery:accountMailConfig().mode,previewRoles:canViewPreview(req),
    googleClientId:googleAuth.clientId(),facebookEnabled:allowsFacebookAuth(req),demoLogins:allowsDemoAuth(req),
    localSignIn:localSignIn(req)
  });
  if(route==='/api/auth/me'&&method==='GET')return reply(res,200,{user:userPublic(userSession(req))});
  if(route==='/api/auth/register'&&method==='POST'){
    if(accountMailConfig().mode==='unavailable')fail(503,'Registration will open when email delivery is configured');
    checkOrigin(req);allowUserAttempt(req,'register');const b=await jsonBody(req);
    const name=validString(b?.name,60,'Name',{required:true}),email=validateEmail(b?.email);
    const password=validString(b?.password,128,'Password',{required:true});if(name.length<2||password.length<8)fail(400,'Name must be at least 2 letters; password at least 8 characters');
    if(db.prepare('SELECT id FROM users WHERE email=?').get(email))fail(409,'Email already registered');
    const id=crypto.randomUUID(),salt=crypto.randomBytes(16).toString('hex');
    try{db.prepare('INSERT INTO users(id,name,email,salt,password_hash,created_at,email_verified) VALUES(?,?,?,?,?,?,0)').run(id,name,email,salt,pwHash(password,salt),new Date().toISOString());}catch(err){if(err.code?.includes('CONSTRAINT'))fail(409,'Email already registered');throw err;}
    issueUserSession(req,res,id);
    let verificationDelivery='failed';
    try{
      verificationDelivery=await sendAccountMail(req,email,'verify',newAccountToken(id,'verify'));
    }catch(error){
      if(error.status!==503)throw error;
    }
    return reply(res,201,{user:{id,name,email,emailVerified:false},verificationRequired:true,verificationDelivery});
  }
  if(route==='/api/auth/login'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'login');const b=await jsonBody(req),email=validateEmail(b?.email),pass=validString(b?.password,128,'Password');
    const user=db.prepare('SELECT * FROM users WHERE email=?').get(email);
    const dummySalt='a'.repeat(32),hash=pwHash(pass,user?.salt||dummySalt);
    if(!user||!crypto.timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(user.password_hash,'hex')))fail(401,'Incorrect email or password');
    if(user.status==='suspended')fail(403,'Your account has been suspended. Please contact Admin.');
    limits.delete('login:'+(deployment.address(req)));
    issueUserSession(req,res,user.id);return reply(res,200,{user:userPublic(user)});
  }
  if(route==='/api/auth/logout'&&method==='POST'){
    checkOrigin(req);const token=userToken(req);if(token)db.prepare('DELETE FROM user_sessions WHERE token_hash=?').run(hashToken(token));res.setHeader('Set-Cookie',userCookie('',req));return reply(res,200,{ok:true});
  }
  if(route==='/api/auth/logout-all'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);
    db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(user.id);
    res.setHeader('Set-Cookie',userCookie('',req));
    return reply(res,200,{ok:true,message:'Logged out from all devices'});
  }
  if(route==='/api/auth/verify/request'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'verify');const user=requireUser(req);
    if(user.email_verified)return reply(res,200,{ok:true,alreadyVerified:true});
    const delivery=await sendAccountMail(req,user.email,'verify',newAccountToken(user.id,'verify'));
    return reply(res,200,{ok:true,delivery});
  }
  if(route==='/api/auth/verify'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'verify-token');const body=await jsonBody(req);
    const userId=consumeToken(body?.token,'verify');
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(userId);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/auth/password/forgot'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'forgot');const body=await jsonBody(req),email=validateEmail(body?.email);
    const delivery=accountMailConfig().mode;
    if(delivery==='unavailable')fail(503,'Email delivery is not configured');
    const user=db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if(user)await sendAccountMail(req,email,'reset',newAccountToken(user.id,'reset'));
    return reply(res,200,{ok:true,delivery,message:'If this email has an account, a reset link will be provided.'});
  }
  if(route==='/api/auth/password/reset'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'reset');const body=await jsonBody(req),password=validString(body?.password,128,'Password',{required:true});
    if(password.length<8)fail(400,'Password must have at least 8 characters');
    const userId=consumeToken(body?.token,'reset'),salt=crypto.randomBytes(16).toString('hex');
    db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt,pwHash(password,salt),userId);
    db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(userId);
    db.prepare('DELETE FROM account_tokens WHERE user_id=?').run(userId);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/auth/google/config'&&method==='GET')return reply(res,200,{...googleAuth.publicConfig(),demoLogins:allowsDemoAuth(req)});
  if(route==='/api/auth/facebook/start'&&method==='GET'){
    if(!allowsFacebookAuth(req))fail(503,'Facebook sign-in is not configured');
    allowUserAttempt(req,'facebook-start');
    const flow=facebookAuth.start(u.searchParams);
    res.setHeader('Set-Cookie',flow.cookie);
    return accountRedirect(res,flow.url);
  }
  if(route==='/api/auth/facebook/callback'&&method==='GET'){
    if(!allowsFacebookAuth(req))fail(503,'Facebook sign-in is not configured');
    const flow=facebookAuth.consume(u.searchParams.get('state'),req.headers.cookie);
    if(!flow)return accountRedirect(res,facebookReturn(null,'expired'));
    res.setHeader('Set-Cookie',facebookAuth.clearCookie);
    if(u.searchParams.has('error'))return accountRedirect(res,facebookReturn(flow,'cancelled'));
    try{
      const fields=await facebookAuth.account(u.searchParams.get('code'));
      signInFromProvider(req,res,'facebook',fields,{verified:false});
      res.appendHeader('Set-Cookie',facebookAuth.clearCookie);
      return accountRedirect(res,flow.next);
    }catch(error){
      const publicError={400:'email',403:'unavailable',409:'existing'}[error.status]||'failed';
      if(error.status===undefined&&error.code)console.error('[FACEBOOK LOGIN]',error.code);
      return accountRedirect(res,facebookReturn(flow,publicError));
    }
  }
  if(route==='/api/auth/social'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'social-login');const b=await jsonBody(req);
    const provider=validString(b?.provider,20,'Provider',{required:true}).toLowerCase();
    if(!['google','facebook'].includes(provider))fail(400,'Supported providers: google, facebook');
    const realGoogle=provider==='google'&&!!googleAuth.clientId();
    if(!realGoogle&&!allowsDemoAuth(req))fail(503,provider==='facebook'?
      'Use the Facebook sign-in button to continue with your Facebook account':'Google sign-in is not configured');
    const fields=realGoogle?await googleAuth.googleLoginFields(b,req):b;
    const result=signInFromProvider(req,res,provider,fields,{demo:!realGoogle});
    limits.delete('social-login:'+(deployment.address(req)));
    return reply(res,result.isNew?201:200,{ok:true,...result});
  }
  if(route==='/api/auth/phone/otp-request'&&method==='POST'){
    checkOrigin(req);allowUserAttempt(req,'phone-otp-req');const b=await jsonBody(req);
    // Tommy (2026-11-06): no SMS service yet, so the code is shown to the browser (devOtp) — anyone could log in with
    // anyone's number. Allowed only for testing on this computer; other devices get "not set up" until SMS is added.
    const localDemo=allowsDemoAuth(req);
    if(!localDemo)fail(503,'Phone sign-in is not set up on this server yet (no SMS service)');
    const phone=normalizePhone(b?.phone);
    const otp=String(crypto.randomInt(100000,1000000));
    const otpHash=hashToken(otp);
    const expiresAt=Math.floor(Date.now()/1000)+300;
    const now=new Date().toISOString();
    db.prepare('INSERT INTO phone_otps(phone,otp_hash,expires_at,attempts,created_at) VALUES(?,?,?,0,?) ON CONFLICT(phone) DO UPDATE SET otp_hash=excluded.otp_hash,expires_at=excluded.expires_at,attempts=0,created_at=excluded.created_at')
      .run(phone,otpHash,expiresAt,now);
    console.log(`[DEV PHONE OTP] ${phone} -> ${otp}`);
    audit('anon','0','auth.phone_otp_request','phone',phone);
    return reply(res,200,{ok:true,message:'OTP sent successfully (valid for 5 minutes)',devOtp:localDemo?otp:undefined,phone});
  }
  if(route==='/api/auth/phone/otp-verify'&&method==='POST'){
    checkOrigin(req);if(!allowsDemoAuth(req))fail(503,'Phone sign-in is not set up on this server yet (no SMS service)');
    allowUserAttempt(req,'phone-otp-ver');const b=await jsonBody(req);
    const phone=normalizePhone(b?.phone);
    const otp=validString(b?.otp,10,'OTP',{required:true}).trim();
    const entry=db.prepare('SELECT * FROM phone_otps WHERE phone=?').get(phone);
    if(!entry)fail(400,'Please request a new OTP first');
    if(entry.expires_at<=Math.floor(Date.now()/1000))fail(400,'OTP has expired. Please request a new one');
    if(entry.attempts>=5)fail(429,'Too many incorrect OTP attempts. Please request a new code');

    const testHash=hashToken(otp);
    if(testHash!==entry.otp_hash){
      db.prepare('UPDATE phone_otps SET attempts=attempts+1 WHERE phone=?').run(phone);
      fail(400,'Incorrect OTP code');
    }
    db.prepare('DELETE FROM phone_otps WHERE phone=?').run(phone);

    let user=db.prepare('SELECT * FROM users WHERE phone=?').get(phone);
    let isNew=false;
    if(user){
      if(user.status==='suspended')fail(403,'Your account has been suspended. Please contact Admin.');
    } else {
      isNew=true;
      const id=crypto.randomUUID(),salt=crypto.randomBytes(16).toString('hex');
      const dummyPass=crypto.randomBytes(24).toString('hex');
      const cleanDigits=phone.replace(/\D/g,'');
      const name=validString(b?.name||('Traveler '+cleanDigits.slice(-4)),60,'Name');
      const email=`phone_${cleanDigits}@phone.unfold.local`;
      db.prepare("INSERT INTO users(id,name,email,salt,password_hash,created_at,email_verified,status,provider,provider_id,avatar_url,phone) VALUES(?,?,?,?,?,?,1,'active','phone',?,?,?)")
        .run(id,name,email,salt,pwHash(dummyPass,salt),new Date().toISOString(),phone,'',phone);
      user=db.prepare('SELECT * FROM users WHERE id=?').get(id);
    }
    limits.delete('phone-otp-ver:'+(deployment.address(req)));
    issueUserSession(req,res,user.id);
    audit(user.id,user.id,'auth.phone_login','users',user.id,{phone,isNew});
    return reply(res,isNew?201:200,{ok:true,user:userPublic(user),isNew});
  }
  if(route==='/api/bookings/notices'&&method==='GET'){
    return reply(res,200,reservations.listNotices(requireUser(req).id,u.searchParams,fail));
  }
  if(route==='/api/bookings/notices/read'&&method==='POST'){
    checkOrigin(req);
    const user=requireUser(req);
    reservations.markNoticeRead(user.id,await jsonBody(req),fail);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/bookings/slots'&&method==='GET'){
    return reply(res,200,reservations.publicSlots(u.searchParams.get('place')||'',fail));
  }
  if(route==='/api/bookings'&&method==='GET'){
    return reply(res,200,reservations.myBookings(requireUser(req).id,u.searchParams));
  }
  if(route==='/api/bookings'&&method==='POST'){
    checkOrigin(req);
    const user=requireUser(req);
    if(!user.email_verified)fail(403,'ยืนยันอีเมลก่อนส่งคำขอจอง');
    allowUserAttempt(req,'booking');
    return reply(res,201,{booking:reservations.book(user.id,await jsonBody(req),validString,fail)});
  }
  const cancelBooking=/^\/api\/bookings\/([a-f0-9-]{36})\/cancel$/.exec(route);
  if(cancelBooking&&method==='POST'){
    checkOrigin(req);
    reservations.cancel(cancelBooking[1],requireUser(req).id,fail);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/bookings/manage'&&method==='GET'){
    return reply(res,200,{branches:reservations.myBranches(requireUser(req).id)});
  }
  const manageBooking=/^\/api\/bookings\/manage\/([-a-z0-9]{1,65})(?:\/(staff|slot|close|decision|cancel-round))?$/.exec(route);
  if(manageBooking&&['GET','POST'].includes(method)){
    const user=requireUser(req),[,place,action]=manageBooking;
    if(method==='GET'&&!action)return reply(res,200,reservations.manage(place,user.id,u.searchParams,fail));
    if(method!=='POST'||!action)fail(405,'Unsupported booking action');
    checkOrigin(req);
    const body=await jsonBody(req);
    if(action==='staff')reservations.changeStaff(place,user.id,body,validString,fail);
    if(action==='slot')return reply(res,201,{id:reservations.createSlot(place,user.id,body,validString,fail)});
    if(action==='close')reservations.closeSlot(place,user.id,validString(body?.id,36,'Slot',{required:true}),fail);
    if(action==='decision'){
      const status=body?.status;
      const reason=validString(body?.reason,300,'เหตุผล',{required:status==='cancelled'});
      reservations.decision(place,user.id,validString(body?.id,36,'Request',{required:true}),status,reason,fail);
    }
    if(action==='cancel-round'){
      const reason=validString(body?.reason,300,'เหตุผล',{required:true});
      return reply(res,200,reservations.cancelRound(place,user.id,validString(body?.id,36,'Slot',{required:true}),reason,fail));
    }
    return reply(res,200,{ok:true});
  }
  const supportRoute=/^\/api\/(admin\/)?support\/cases(?:\/([a-f0-9-]{36}))?$/.exec(route);
  if(supportRoute&&['GET','POST'].includes(method)){
    const team=!!supportRoute[1],id=supportRoute[2];
    const actor=team?requireAdmin(req):requireUser(req);
    const ownerId=team?null:actor.id;
    if(method==='GET')return reply(res,200,id?{case:supportCases.details(id,ownerId,fail)}:supportCases.list(u.searchParams,ownerId,fail));
    checkOrigin(req);
    if(!team)allowUserAttempt(req,'support-message');
    const body=await jsonBody(req);
    if(!id){
      if(team)fail(405,'Only account holders can open cases');
      return reply(res,201,{case:supportCases.create(ownerId,body,validString,fail)});
    }
    const item=supportCases.respond(id,ownerId,body,validString,fail);
    if(team)auditAdmin(req,'support.case_updated','support_case',id,{status:item.status});
    return reply(res,200,{case:item});
  }
  if(route==='/api/me/profile'&&method==='PATCH'){
    checkOrigin(req);const user=requireUser(req),body=await jsonBody(req);
    const name=validString(body?.name,60,'Name',{required:true});if(name.length<2)fail(400,'Name must be at least 2 characters');
    db.prepare('UPDATE users SET name=? WHERE id=?').run(name,user.id);
    return reply(res,200,{user:userPublic(db.prepare('SELECT id,name,email,email_verified,status FROM users WHERE id=?').get(user.id))});
  }
  if(route==='/api/me/account/export'&&method==='GET'){
    const user=requireUser(req);
    const account=db.prepare('SELECT created_at FROM users WHERE id=?').get(user.id);
    const itineraryRows=db.prepare('SELECT * FROM user_itineraries WHERE user_id=? ORDER BY updated_at DESC').all(user.id);
    const collectionRows=db.prepare(`
      SELECT kind, place_slug AS placeId, position FROM user_collections WHERE user_id=?
      UNION ALL SELECT kind, osm_id, position FROM user_osm_collections WHERE user_id=?
      ORDER BY kind, position
    `).all(user.id,user.id);
    const folders=db.prepare('SELECT id,name,color,icon,created_at AS createdAt FROM user_folders WHERE user_id=? ORDER BY created_at').all(user.id);
    const folderPlaces=db.prepare('SELECT place_slug AS placeId,added_at AS addedAt FROM folder_places WHERE folder_id=? ORDER BY position,added_at');
    const reviews=db.prepare('SELECT id,place_slug,stars,text,photo,status,created_at,updated_at FROM reviews WHERE user_id=? ORDER BY created_at').all(user.id)
      .map(row=>reviewPublic({...row,name:user.name},true));
    const reports=db.prepare(`SELECT id,category,title,description,location_name AS locationName,lat,lon,photo,status,created_at AS createdAt
      FROM travel_safety_reports WHERE user_id=? ORDER BY created_at`).all(user.id);
    const business=businessOf(user.id);
    const businessData=business?{
      profile:businessPublic(business),
      submissions:db.prepare('SELECT * FROM business_submissions WHERE business_id=? ORDER BY created_at').all(business.id).map(submissionPublic),
      places:ownerPlaces(business.id).map(row=>rowToPlace(row))
    }:null;
    return reply(res,200,{
      exportedAt:new Date().toISOString(),
      account:{...userPublic(user),createdAt:account.created_at},
      itineraries:itineraryRows.map(row=>({...itineraryPublic(row),groups:JSON.parse(row.days_json)})),
      collections:collectionRows,
      folders:folders.map(folder=>({...folder,places:folderPlaces.all(folder.id)})),
      reviews,reports,business:businessData,supportCases:supportCases.accountExport(user.id),
      bookings:reservations.accountExport(user.id)
    },{'Content-Disposition':'attachment; filename="goaround-account.json"'});
  }
  if(route==='/api/me/account'&&method==='DELETE'){
    checkOrigin(req);const user=requireUser(req);
    const body=await jsonBody(req).catch(()=>({}));
    const userRow=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    if(body?.password){
      const test=pwHash(body.password,userRow.salt);
      if(!crypto.timingSafeEqual(Buffer.from(test,'hex'),Buffer.from(userRow.password_hash,'hex'))){
        fail(401,'Incorrect password');
      }
    }
    db.exec('BEGIN');
    try{
      db.prepare("INSERT OR IGNORE INTO account_deleted_media(kind,filename) SELECT 'review',filename FROM review_media WHERE owner_id=?").run(user.id);
      db.prepare("INSERT OR IGNORE INTO account_deleted_media(kind,filename) SELECT 'safety',filename FROM safety_media WHERE owner_id=?").run(user.id);
      db.prepare('DELETE FROM users WHERE id=?').run(user.id);
      audit('user',user.id,'account.delete','user',user.id,{reason:'User requested account closure'});
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    removeDeletedAccountMedia();
    res.setHeader('Set-Cookie',userCookie('',req));
    return reply(res,200,{ok:true,message:'Account successfully deleted'});
  }

  if(route==='/api/trip-teams'&&method==='GET'){
    return reply(res,200,{trips:tripTeams.list(requireUser(req).id)});
  }
  if(route==='/api/trip-teams/join'&&method==='POST'){
    checkOrigin(req);
    const user=requireUser(req);
    const body=await jsonBody(req);
    return reply(res,200,{tripId:tripTeams.join(body?.token,user.id)});
  }
  const teamRoute=/^\/api\/trip-teams\/([a-f0-9-]{36})(?:\/(invite|proposal|vote|accept|compare|apply-plan|members\/([a-f0-9-]{36})))?$/.exec(route);
  if(teamRoute){
    const user=requireUser(req);
    const [,id,action,memberId]=teamRoute;
    if(!action&&method==='GET')return reply(res,200,{board:tripTeams.board(id,user.id)});
    if(action==='compare'&&method==='GET')return reply(res,200,{plans:tripTeams.compare(id,user.id)});
    checkOrigin(req);
    if(action==='apply-plan'&&method==='POST'){
      const body=await jsonBody(req);
      tripTeams.applyPlan(id,user.id,body?.key,body?.version);
      return reply(res,200,{board:tripTeams.board(id,user.id)});
    }
    if(action==='invite'&&method==='POST')return reply(res,201,tripTeams.createInvite(id,user.id));
    if(action==='invite'&&method==='DELETE'){
      tripTeams.revokeInvite(id,user.id);
      return reply(res,200,{ok:true});
    }
    if(memberId&&method==='DELETE'){
      tripTeams.removeMember(id,user.id,memberId);
      return reply(res,200,{ok:true});
    }
    if((action==='proposal'&&method==='POST')||(action==='vote'&&method==='PUT')||(action==='accept'&&method==='POST')){
      const body=await jsonBody(req);
      const placeId=validString(body?.placeId,65,'Place ID',{required:true});
      if(!/^[a-z0-9-]{1,65}$/.test(placeId))fail(400,'Invalid place');
      if(action==='proposal')tripTeams.putProposal(id,user.id,placeId);
      if(action==='vote')tripTeams.vote(id,user.id,placeId,body.wanted);
      if(action==='accept')tripTeams.accept(id,user.id,placeId,body.dayIndex);
      return reply(res,200,{board:tripTeams.board(id,user.id)});
    }
    fail(405,'Method not allowed');
  }

  const sharedTrip=/^\/api\/trips\/shared\/([A-Za-z0-9_-]{43})$/.exec(route);
  if(sharedTrip&&method==='GET'){
    const row=db.prepare(`
      SELECT i.*,s.include_budget FROM itinerary_shares s
      JOIN user_itineraries i ON i.id=s.itinerary_id
      JOIN users u ON u.id=i.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'
    `).get(hashToken(sharedTrip[1]),Math.floor(Date.now()/1000));
    if(!row)fail(404,'This trip link is unavailable');
    const trip=itineraryPublic(row,true);
    const osm=new Map((trip.osmPlaces||[]).map(place=>[place.id,place]));
    const days=trip.groups.map(group=>group.flatMap(id=>{
      const place=osmPlaces.ID_PATTERN.test(id)?osm.get(id):rowToPlace(getRow.get(id));
      return place?[{id,th:place.th,en:place.en,locTh:place.locTh,locEn:place.locEn,
        lat:place.lat,lon:place.lon,googlePlaceId:place.googlePlaceId,category:place.category,
        visit:place.visit,visitMinutes:place.visitMinutes,openingHours:place.openingHours,
        checkedOn:place.checkedOn,photo:place.photo,priceFrom:place.priceFrom,currency:place.currency,isSme:place.isSme}]:[];
    }));
    const shared={title:trip.title,startDate:trip.startDate,travelMode:trip.travelMode,hoursPerDay:trip.hoursPerDay,days};
    if(row.include_budget){
      const summary=TravalCost.budgetSummary(trip.budget,trip.budgetBreakdown,trip.travelers);
      if(summary.target!==null||summary.estimated!==null)shared.budgetSummary={...summary,currency:trip.currency,travelers:trip.travelers};
    }
    return reply(res,200,{trip:shared},
      {'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'});
  }
  const itineraryShare=/^\/api\/me\/itineraries\/([a-f0-9-]{36})\/share$/.exec(route);
  if(itineraryShare&&['GET','POST','DELETE'].includes(method)){
    const user=requireUser(req);
    const id=itineraryShare[1];
    if(!db.prepare('SELECT 1 FROM user_itineraries WHERE id=? AND user_id=?').get(id,user.id))fail(404,'Trip not found');
    const now=Math.floor(Date.now()/1000);
    if(method==='GET'){
      const row=db.prepare('SELECT expires_at,include_budget FROM itinerary_shares WHERE itinerary_id=? AND expires_at>?').get(id,now);
      return reply(res,200,{active:!!row,expiresAt:row?new Date(row.expires_at*1000).toISOString():null,includeBudget:!!row?.include_budget});
    }
    checkOrigin(req);
    if(method==='DELETE'){
      db.prepare('DELETE FROM itinerary_shares WHERE itinerary_id=?').run(id);
      return reply(res,200,{active:false,expiresAt:null});
    }
    const body=String(req.headers['content-type']||'').startsWith('application/json')?await jsonBody(req):null;
    const includeBudget=body?.includeBudget===true;
    if(!db.prepare('SELECT 1 FROM user_itineraries WHERE id=? AND user_id=?').get(id,user.id))fail(404,'Trip not found');
    const token=crypto.randomBytes(32).toString('base64url');
    const expiresAt=now+30*24*60*60;
    db.prepare(`INSERT INTO itinerary_shares(itinerary_id,token_hash,expires_at,include_budget) VALUES(?,?,?,?)
      ON CONFLICT(itinerary_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,include_budget=excluded.include_budget`)
      .run(id,hashToken(token),expiresAt,Number(includeBudget));
    return reply(res,201,{active:true,url:'/shared-trip.html#'+token,expiresAt:new Date(expiresAt*1000).toISOString(),includeBudget});
  }

  // Private trip plans are owned by the authenticated traveller, not the business account.
  if((route==='/api/me/itineraries'||route==='/api/itineraries')&&method==='GET'){
    const user=requireUser(req);
    const rows=db.prepare('SELECT * FROM user_itineraries WHERE user_id=? ORDER BY updated_at DESC LIMIT 100').all(user.id);
    return reply(res,200,{itineraries:rows.map(row=>itineraryPublic(row))});
  }
  if((route==='/api/me/itineraries'||route==='/api/itineraries')&&method==='POST'){
    checkOrigin(req);const user=requireUser(req),body=await jsonBody(req);
    const draftId=body?.clientDraftId??null;
    if(draftId!==null){
      if(typeof draftId!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(draftId))fail(400,'Invalid draft ID');
      const existing=db.prepare('SELECT * FROM user_itineraries WHERE user_id=? AND client_draft_id=?').get(user.id,draftId);
      if(existing)return reply(res,200,{itinerary:itineraryPublic(existing)});
    }
    const p=normalizeItinerary(body);
    const count=db.prepare('SELECT count(*) AS n FROM user_itineraries WHERE user_id=?').get(user.id).n;
    if(count>=40)fail(429,'Maximum 40 trip plans per account');
    const id=crypto.randomUUID(),now=new Date().toISOString();
    db.prepare('INSERT INTO user_itineraries(id,user_id,title,days,hours_per_day,currency,budget,travel_mode,days_json,created_at,updated_at,budget_breakdown_json,start_date,travelers,vehicles,client_draft_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
     .run(id,user.id,p.title,p.days,p.hoursPerDay,p.currency,p.budget,p.travelMode,JSON.stringify(p.groups),now,now,JSON.stringify(p.budgetBreakdown||{}),p.startDate,p.travelers,p.vehicles,draftId);
    return reply(res,201,{itinerary:itineraryPublic(db.prepare('SELECT * FROM user_itineraries WHERE id=?').get(id))});
  }
  const addStopMatch=/^\/api\/(?:me\/)?itineraries\/([a-f0-9-]{36})\/add-stop$/.exec(route);
  if(addStopMatch&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);
    const b=await jsonBody(req);
    const row=db.prepare('SELECT * FROM user_itineraries WHERE id=? AND user_id=?').get(addStopMatch[1],user.id);
    if(!row)fail(404,'Trip not found');
    const dayIndex=Number(b?.dayIndex);
    const placeSlug=validString(b?.placeSlug||b?.placeId,65,'Place ID',{required:true});
    appendItineraryStop(row,placeSlug,dayIndex);
    return reply(res,200,{itinerary:itineraryPublic(db.prepare('SELECT * FROM user_itineraries WHERE id=?').get(row.id))});
  }
  const tripMatch=/^\/api\/(?:me\/)?itineraries\/([a-f0-9-]{36})$/.exec(route);
  if(tripMatch){
    const user=requireUser(req);
    const row=db.prepare('SELECT * FROM user_itineraries WHERE id=? AND user_id=?').get(tripMatch[1],user.id);
    if(!row)fail(404,'Trip not found');
    if(method==='GET')return reply(res,200,{itinerary:itineraryPublic(row,true)});
    if(method==='PUT'){
      checkOrigin(req);
      const body=await jsonBody(req);
      const latest=db.prepare('SELECT * FROM user_itineraries WHERE id=? AND user_id=?').get(row.id,user.id);
      if(!latest)fail(404,'Trip not found');
      if(body?.expectedUpdatedAt&&body.expectedUpdatedAt!==latest.updated_at)fail(409,'ทริปมีการอัปเดตแล้ว เปิดแผนล่าสุดก่อนบันทึกอีกครั้ง');
      const p=normalizeItinerary(body,latest);
      db.prepare('UPDATE user_itineraries SET title=?,days=?,hours_per_day=?,currency=?,budget=?,travel_mode=?,days_json=?,budget_breakdown_json=?,start_date=?,travelers=?,vehicles=?,updated_at=? WHERE id=? AND user_id=?')
       .run(p.title,p.days,p.hoursPerDay,p.currency,p.budget,p.travelMode,JSON.stringify(p.groups),JSON.stringify(p.budgetBreakdown||{}),p.startDate,p.travelers,p.vehicles,itineraryUpdatedAt(latest),row.id,user.id);
      return reply(res,200,{itinerary:itineraryPublic(db.prepare('SELECT * FROM user_itineraries WHERE id=?').get(row.id))});
    }
    if(method==='DELETE'){
      checkOrigin(req);db.prepare('DELETE FROM user_itineraries WHERE id=? AND user_id=?').run(row.id,user.id);
      return reply(res,200,{ok:true});
    }
  }
  if(route==='/api/me/collections'&&method==='GET'){
    const user=requireUser(req);
    const saved=collectionWithOsm(user.id,'saved'),trip=collectionWithOsm(user.id,'trip'); // Tommy: includes OSM places, in order
    const result={saved,trip};
    // Tommy: details of the OpenStreetMap places in these lists, so any device can show them
    result.osmPlaces=osmPlaces.getByIds(DATA,[...saved,...trip].filter(id=>osmPlaces.ID_PATTERN.test(id)))||[];
    if(u.searchParams.get('populated')==='1'){
      result.savedPlaces=saved.map(s=>{const p=getRow.get(s);return p?rowToPlace(p):null;}).filter(Boolean);
      result.tripPlaces=trip.map(s=>{const p=getRow.get(s);return p?rowToPlace(p):null;}).filter(Boolean);
    }
    return reply(res,200,result);
  }
  if(route==='/api/me/collections'&&method==='PUT'){
    checkOrigin(req);const user=requireUser(req),b=await jsonBody(req);
    if(!b||typeof b!=='object'||!Array.isArray(b.saved)||!Array.isArray(b.trip)||b.saved.length>100||b.trip.length>100)fail(400,'Invalid collection (max 100 per list)');
    for(const kind of ['saved','trip']){
      if(b[kind].some(v=>typeof v!=='string'||!/^[-a-z0-9]{1,65}$/.test(v)))fail(400,'Invalid place identifier');
      const ids=new Set(b[kind]);if(ids.size!==b[kind].length)fail(400,'Duplicate place');
      // Tommy: OpenStreetMap ids are checked against the imported OSM place file (when it is imported)
      const osmIds=[...ids].filter(id=>osmPlaces.ID_PATTERN.test(id));
      const known=osmPlaces.getByIds(DATA,osmIds);
      if(known&&known.length!==osmIds.length)fail(400,'Unknown OpenStreetMap place');
      for(const id of ids)if(!osmPlaces.ID_PATTERN.test(id))publishedPlace(id);
    }
    db.exec('BEGIN');try{
      for(const kind of ['saved','trip']){
        db.prepare('DELETE FROM user_collections WHERE user_id=? AND kind=?').run(user.id,kind);
        db.prepare('DELETE FROM user_osm_collections WHERE user_id=? AND kind=?').run(user.id,kind); // Tommy
        const insert=db.prepare('INSERT INTO user_collections(user_id,place_slug,kind,position) VALUES(?,?,?,?)');
        const insertOsm=db.prepare('INSERT INTO user_osm_collections(user_id,osm_id,kind,position) VALUES(?,?,?,?)'); // Tommy
        b[kind].forEach((id,index)=>(osmPlaces.ID_PATTERN.test(id)?insertOsm:insert).run(user.id,id,kind,index));
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    return reply(res,200,{saved:collectionWithOsm(user.id,'saved'),trip:collectionWithOsm(user.id,'trip')}); // Tommy: with OSM places
  }
  // v2.7: Custom User Folders (by province/theme)
  if(route==='/api/me/folders'&&method==='GET'){
    const user=requireUser(req);
    const folders=db.prepare('SELECT * FROM user_folders WHERE user_id=? ORDER BY created_at ASC').all(user.id);
    const countStmt=db.prepare('SELECT count(*) AS n FROM folder_places WHERE folder_id=?');
    const result=folders.map(f=>{
      const placeCount=countStmt.get(f.id).n;
      return {id:f.id,name:f.name,color:f.color,icon:f.icon,createdAt:f.created_at,placeCount};
    });
    return reply(res,200,{folders:result});
  }
  if(route==='/api/me/folders'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);
    const b=await jsonBody(req);
    const name=validString(b?.name,60,'Folder name',{required:true});
    const color=validString(b?.color||'#172B23',20,'Color');
    const icon=validString(b?.icon||'📁',10,'Icon');
    const id=crypto.randomUUID(),now=new Date().toISOString();
    db.prepare('INSERT INTO user_folders(id,user_id,name,color,icon,created_at) VALUES(?,?,?,?,?,?)')
      .run(id,user.id,name,color,icon,now);
    return reply(res,201,{folder:{id,name,color,icon,createdAt:now,placeCount:0}});
  }
  const folderMatch=/^\/api\/me\/folders\/([a-f0-9-]{36})$/.exec(route);
  if(folderMatch&&method==='DELETE'){
    checkOrigin(req);const user=requireUser(req);
    const f=db.prepare('SELECT id FROM user_folders WHERE id=? AND user_id=?').get(folderMatch[1],user.id);
    if(!f)fail(404,'Folder not found');
    db.prepare('DELETE FROM user_folders WHERE id=? AND user_id=?').run(f.id,user.id);
    return reply(res,200,{ok:true});
  }
  const folderPlacesMatch=/^\/api\/me\/folders\/([a-f0-9-]{36})\/places$/.exec(route);
  if(folderPlacesMatch&&method==='GET'){
    const user=requireUser(req);
    const f=db.prepare('SELECT id,name FROM user_folders WHERE id=? AND user_id=?').get(folderPlacesMatch[1],user.id);
    if(!f)fail(404,'Folder not found');
    const rows=db.prepare('SELECT p.* FROM places p JOIN folder_places fp ON fp.place_slug=p.slug WHERE fp.folder_id=? ORDER BY fp.position ASC, fp.added_at DESC').all(f.id);
    return reply(res,200,{folderId:f.id,folderName:f.name,places:rows.map(r=>rowToPlace(r))});
  }
  if(folderPlacesMatch&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);
    const f=db.prepare('SELECT id FROM user_folders WHERE id=? AND user_id=?').get(folderPlacesMatch[1],user.id);
    if(!f)fail(404,'Folder not found');
    const b=await jsonBody(req);
    const placeSlug=validString(b?.placeId||b?.placeSlug,65,'Place ID',{required:true});
    publishedPlace(placeSlug);
    const exists=db.prepare('SELECT 1 FROM folder_places WHERE folder_id=? AND place_slug=?').get(f.id,placeSlug);
    if(!exists){
      const pos=db.prepare('SELECT count(*) AS n FROM folder_places WHERE folder_id=?').get(f.id).n;
      db.prepare('INSERT INTO folder_places(folder_id,place_slug,position,added_at) VALUES(?,?,?,?)')
        .run(f.id,placeSlug,pos,new Date().toISOString());
    }
    return reply(res,200,{ok:true,placeId:placeSlug});
  }
  const folderPlaceDeleteMatch=/^\/api\/me\/folders\/([a-f0-9-]{36})\/places\/([a-z0-9-]{1,65})$/.exec(route);
  if(folderPlaceDeleteMatch&&method==='DELETE'){
    checkOrigin(req);const user=requireUser(req);
    const f=db.prepare('SELECT id FROM user_folders WHERE id=? AND user_id=?').get(folderPlaceDeleteMatch[1],user.id);
    if(!f)fail(404,'Folder not found');
    db.prepare('DELETE FROM folder_places WHERE folder_id=? AND place_slug=?').run(f.id,folderPlaceDeleteMatch[2]);
    return reply(res,200,{ok:true});
  }

  if(route==='/api/me/reviews'&&method==='GET'){
    const user=requireUser(req);const rows=db.prepare('SELECT r.*,u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.user_id=? ORDER BY r.updated_at DESC').all(user.id);return reply(res,200,{reviews:rows.map(r=>reviewPublic(r,true))});
  }
  if(route==='/api/reviews/upload'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req),body=await jsonBody(req);
    const img=uploadImageTo(body,REVIEW_UPLOADS,'/review-media/');
    db.prepare('INSERT INTO review_media(filename,owner_id,created_at) VALUES(?,?,?)').run(path.basename(img.url),user.id,new Date().toISOString());
    return reply(res,201,img);
  }
  const myReview=/^\/api\/places\/([a-z0-9-]{1,65})\/my-review$/.exec(route);
  if(myReview&&method==='PUT'){
    checkOrigin(req);const user=requireUser(req);if(REQUIRE_VERIFICATION&&!user.email_verified)fail(403,'Verify your email before reviewing');publishedPlace(myReview[1]);const b=normalReview(await jsonBody(req),user.id);
    const old=db.prepare('SELECT id,created_at FROM reviews WHERE user_id=? AND place_slug=?').get(user.id,myReview[1]);const now=new Date().toISOString();
    if(old){db.prepare("UPDATE reviews SET stars=?,text=?,photo=?,status='pending',updated_at=?,moderated_at=NULL WHERE id=?").run(b.stars,b.text,b.photo,now,old.id);}
    else{db.prepare('INSERT INTO reviews(id,user_id,place_slug,stars,text,photo,status,created_at,updated_at) VALUES(?,?,?,?,?,?,\'pending\',?,?)').run(crypto.randomUUID(),user.id,myReview[1],b.stars,b.text,b.photo,now,now);}
    const row=db.prepare('SELECT r.*,u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.user_id=? AND r.place_slug=?').get(user.id,myReview[1]);return reply(res,200,{review:reviewPublic(row,true)});
  }
  if(myReview&&method==='DELETE'){
    checkOrigin(req);const user=requireUser(req);
    db.prepare('DELETE FROM reviews WHERE user_id=? AND place_slug=?').run(user.id,myReview[1]);return reply(res,200,{ok:true});
  }
  // TRAVEL SAFETY & SCAM REPORTS - moderated safety warnings for travellers
  if(route==='/api/safety/reports'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);
    allowUserAttempt(req,'safety-report');
    const b=await jsonBody(req);
    const category=validString(b?.category,30,'Category',{required:true});
    if(!['overcharging','transport','scam','danger','other'].includes(category))fail(400,'Invalid category');
    const title=validString(b?.title,120,'Title',{required:true});
    const description=validString(b?.description,2000,'Description',{required:true});
    const locationName=validString(b?.locationName||b?.location_name,160,'Location name',{required:true});
    const lat=parsedCoord(b?.lat,'latitude',-85,85);
    const lon=parsedCoord(b?.lon,'longitude',-180,180);
    const photo=b?.photo?validString(b.photo,256,'Photo'):'';
    if(photo){
      const evidence=/^\/safety-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(photo);
      if(!evidence||db.prepare('SELECT owner_id FROM safety_media WHERE filename=?').get(evidence[1])?.owner_id!==user.id){
        fail(400,'Use an evidence photo uploaded from your account');
      }
    }
    const id=crypto.randomUUID(),now=new Date().toISOString();
    db.prepare('INSERT INTO travel_safety_reports(id,user_id,category,title,description,location_name,lat,lon,photo,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id,user.id,category,title,description,locationName,lat,lon,photo,'pending',now,now);
    audit('user',user.id,'safety_report.create','safety_report',id,{category,locationName});
    return reply(res,201,{report:{id,category,title,description,locationName,lat,lon,photo,status:'pending',createdAt:now}});
  }
  if(route==='/api/me/safety-reports'&&method==='GET'){
    const user=requireUser(req);
    const rows=db.prepare('SELECT * FROM travel_safety_reports WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(user.id);
    return reply(res,200,{reports:rows.map(r=>({id:r.id,category:r.category,title:r.title,description:r.description,locationName:r.location_name,lat:r.lat,lon:r.lon,photo:r.photo,status:r.status,adminNote:r.admin_note,createdAt:r.created_at}))});
  }
  if(route==='/api/safety/upload'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);allowUserAttempt(req,'evidence-upload');
    const body=await jsonBody(req);
    const img=uploadImageTo(body,SAFETY_UPLOADS,'/safety-media/');
    db.prepare('INSERT INTO safety_media(filename,owner_id,created_at) VALUES(?,?,?)').run(path.basename(img.url),user.id,new Date().toISOString());
    return reply(res,201,img);
  }
  // BUSINESS PORTAL - independent traveler accounts, no admin privileges.
  if(route==='/api/business/me'&&method==='GET'){
    const user=requireUser(req),business=businessOf(user.id);
    return reply(res,200,{user:userPublic(user),business:businessPublic(business),places:business?ownerPlaces(business.id):[],submissions:business?db.prepare('SELECT * FROM business_submissions WHERE business_id=? ORDER BY updated_at DESC LIMIT 100').all(business.id).map(submissionPublic):[]});
  }
  if(route==='/api/business/dashboard'&&method==='GET'){
    const {business}=requireBusiness(req);
    const status=u.searchParams.get('status')||'all';
    if(!['all','draft','pending','approved','rejected'].includes(status))fail(400,'Invalid status');
    const filters=[['business_id=?',business.id]];
    if(status!=='all')filters.push(['status=?',status]);
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:'*',from:'business_submissions',filters,
      order:'updated_at DESC,id DESC',defaultLimit:15
    });
    const since=new Date(Date.now()-30*86400000).toISOString();
    const events=business.status==='approved'?db.prepare(`
      SELECT e.event_type AS type,count(*) AS total
      FROM place_events e
      JOIN place_owners o ON o.place_slug=e.place_slug
      JOIN places p ON p.slug=o.place_slug
      WHERE o.business_id=? AND p.status='published' AND e.created_at>=?
      GROUP BY e.event_type
    `).all(business.id,since):[];
    const metrics=Object.fromEntries(events.map(event=>[event.type,event.total]));
    const through=new Date().toISOString();
    const seenAt=db.prepare('SELECT seen_at FROM business_review_reads WHERE business_id=?').get(business.id)?.seen_at||'';
    const unseenSubmissions=db.prepare("SELECT count(*) AS total FROM business_submissions WHERE business_id=? AND reviewed_at>? AND reviewed_at<=? AND status IN ('approved','rejected')").get(business.id,seenAt,through).total;
    const unseenPages=db.prepare("SELECT count(*) AS total FROM shop_pages s JOIN place_owners o ON o.place_slug=s.place_slug WHERE o.business_id=? AND s.reviewed_at>? AND s.reviewed_at<=? AND s.status IN ('approved','rejected')").get(business.id,seenAt,through).total;
    return reply(res,200,{metrics,since,submissions:rows.map(submissionPublic),pagination,notices:{unseenSubmissions,unseenPages,through}});
  }
  if(route==='/api/business/dashboard/seen'&&method==='POST'){
    checkOrigin(req);
    const {business}=requireBusiness(req);
    const through=validString((await jsonBody(req))?.through,24,'Notification time',{required:true});
    const date=Date.parse(through);
    if(!Number.isFinite(date)||new Date(date).toISOString()!==through||date>Date.now())fail(400,'Invalid notification time');
    db.prepare("INSERT INTO business_review_reads(business_id,seen_at) VALUES(?,?) ON CONFLICT(business_id) DO UPDATE SET seen_at=max(business_review_reads.seen_at,excluded.seen_at)").run(business.id,through);
    return reply(res,200,{ok:true});
  }
  if(route==='/api/business/register'&&method==='POST'){
    checkOrigin(req);const user=requireUser(req);allowUserAttempt(req,'business-register');
    const body=await jsonBody(req);
    if(businessOf(user.id))fail(409,'Your account already has a business profile');
    const b=businessInfo(body),id=crypto.randomUUID(),now=new Date().toISOString();
    db.prepare("INSERT INTO businesses(id,owner_id,name,type,contact_email,phone,website,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'pending',?,?)")
      .run(id,user.id,b.name,b.type,b.contactEmail,b.phone,b.website,b.description,now,now);
    audit('owner',user.id,'business.register','business',id,{type:b.type});return reply(res,201,{business:businessPublic(businessOf(user.id))});
  }
  if(route==='/api/business/me'&&method==='PATCH'){
    checkOrigin(req);const {business}=requireBusiness(req);if(business.status==='suspended')fail(403,'Contact Admin about this account');
    const b=businessInfo(await jsonBody(req)),now=new Date().toISOString();
    db.prepare('UPDATE businesses SET name=?,type=?,contact_email=?,phone=?,website=?,description=?,status=?,admin_note=?,updated_at=? WHERE id=?')
      .run(b.name,b.type,b.contactEmail,b.phone,b.website,b.description,business.status==='rejected'?'pending':business.status,business.status==='rejected'?'':business.admin_note,now,business.id);
    audit('owner',business.owner_id,'business.update','business',business.id,{status:business.status});return reply(res,200,{business:businessPublic(businessOf(business.owner_id))});
  }
  if(route==='/api/business/uploads'&&method==='POST'){
    checkOrigin(req);const {business}=requireBusiness(req,true);
    const count=db.prepare('SELECT count(*) AS n FROM business_media WHERE business_id=?').get(business.id).n;
    if(count>=60)fail(429,'Maximum 60 business images in this local version');
    const img=uploadImageTo(await jsonBody(req));
    db.prepare('INSERT INTO business_media(filename,business_id,created_at) VALUES(?,?,?)').run(path.basename(img.url),business.id,new Date().toISOString());
    return reply(res,201,img);
  }
  if(route==='/api/business/submissions'&&method==='POST'){
    checkOrigin(req);const {user,business}=requireBusiness(req,true);
    if(!user.email_verified)fail(403,'Verify your email before submitting business places');
    const count=db.prepare("SELECT count(*) AS n FROM business_submissions WHERE business_id=? AND status IN ('pending','draft')").get(business.id).n;
    if(count>=20)fail(429,'Maximum 20 open submissions');
    const body=await jsonBody(req),action=validString(body?.action,10,'action',{required:true}),placeSlug=validString(body?.placeId,65,'Place ID');
    const place=checkSubmissionAccess(business,action,placeSlug);
    let payload={},evidence='';
    if(action==='claim'){
      evidence=validString(body?.evidence,2000,'Ownership evidence');
      if(place?.osmPoint)payload=claimPlaceSnapshot(place.osmPoint);
    }
    else payload=normalizeBusinessPlace(business.id,action==='edit'?placeSlug:null,body?.payload);
    const id=crypto.randomUUID(),t=new Date().toISOString();
    db.prepare("INSERT INTO business_submissions(id,business_id,action,place_slug,payload_json,evidence,base_updated_at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'draft',?,?)")
      .run(id,business.id,action,placeSlug||null,JSON.stringify(payload),evidence,place?.updated_at||'',t,t);
    const result=db.prepare('SELECT * FROM business_submissions WHERE id=?').get(id);
    audit('owner',user.id,'proposal.create','submission',id,{action,placeId:placeSlug||null});return reply(res,201,{submission:submissionPublic(result)});
  }
  const ownSub=/^\/api\/business\/submissions\/([a-f0-9-]{36})(?:\/(submit))?$/.exec(route);
  if(ownSub){
    checkOrigin(req);const {user,business}=requireBusiness(req,true);
    const current=db.prepare('SELECT * FROM business_submissions WHERE id=? AND business_id=?').get(ownSub[1],business.id);
    if(!current)fail(404,'Submission not found');
    if(ownSub[2]==='submit'&&method==='POST'){
      if(!user.email_verified)fail(403,'Verify email before submitting');
      if(!['draft','rejected'].includes(current.status))fail(409,'Submission already submitted');
      validateSubmission(business,current,true);
      const t=new Date().toISOString();
      db.prepare("UPDATE business_submissions SET status='pending',admin_note='',reviewed_at=NULL,updated_at=? WHERE id=?").run(t,current.id);
      audit('owner',user.id,'proposal.submit','submission',current.id,{action:current.action});return reply(res,200,{submission:submissionPublic(db.prepare('SELECT * FROM business_submissions WHERE id=?').get(current.id))});
    }
    if(!ownSub[2]&&method==='PUT'){
      if(!['draft','rejected'].includes(current.status))fail(409,'Pending or approved proposals cannot be edited');
      const body=await jsonBody(req);let payload={},evidence='';
      const currentPlace=checkSubmissionAccess(business,current.action,current.place_slug);
      if(current.action==='claim'){
        evidence=validString(body?.evidence,2000,'Ownership evidence');
        if(currentPlace?.osmPoint)payload=claimPlaceSnapshot(currentPlace.osmPoint);
      }
      else payload=normalizeBusinessPlace(business.id,current.action==='edit'?current.place_slug:null,body?.payload);
      const t=new Date().toISOString();
      db.prepare("UPDATE business_submissions SET payload_json=?,evidence=?,base_updated_at=?,status='draft',admin_note='',reviewed_at=NULL,updated_at=? WHERE id=?")
       .run(JSON.stringify(payload),evidence,current.action==='edit'?currentPlace.updated_at:current.base_updated_at,t,current.id);
      return reply(res,200,{submission:submissionPublic(db.prepare('SELECT * FROM business_submissions WHERE id=?').get(current.id))});
    }
    if(!ownSub[2]&&method==='DELETE'){
      if(!['draft','rejected'].includes(current.status))fail(409,'Cannot delete a pending or approved submission');
      db.prepare('DELETE FROM business_submissions WHERE id=?').run(current.id);return reply(res,200,{ok:true});
    }
  }
  requireAdmin(req);
  if(route==='/api/admin/staff'&&method==='GET'){
    const staff=db.prepare('SELECT id,username,name,role,status FROM admin_team ORDER BY username').all();
    return reply(res,200,{staff:staff.map(adminRoles.publicAccount)});
  }
  if(route==='/api/admin/staff'&&method==='POST'){
    checkOrigin(req);
    const body=await jsonBody(req),username=teamUsername(body?.username);
    const name=validString(body?.name,60,'Name',{required:true}),password=teamPassword(body?.password);
    const role=body?.role;
    if(!adminRoles.canAssign(role))fail(400,'Choose a staff role');
    if(db.prepare('SELECT 1 FROM admin_team WHERE username=?').get(username))fail(409,'Username already exists');
    const id=crypto.randomUUID(),now=new Date().toISOString(),salt=crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO admin_team(id,username,name,role,salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id,username,name,role,salt,pwHash(password,salt),now,now);
    auditAdmin(req,'staff.create','admin',id,{username,role});
    return reply(res,201,{staff:adminRoles.publicAccount({id,username,name,role,status:'active'})});
  }
  const staffMatch=/^\/api\/admin\/staff\/([a-f0-9-]{36})$/.exec(route);
  if(staffMatch&&method==='PATCH'){
    checkOrigin(req);
    const body=await jsonBody(req),member=db.prepare('SELECT * FROM admin_team WHERE id=?').get(staffMatch[1]);
    if(!member)fail(404,'Staff account not found');
    const role=body?.role??member.role,status=body?.status??member.status;
    if(!adminRoles.canAssign(role)||!['active','suspended'].includes(status))fail(400,'Invalid role or status');
    const changedPassword=body?.password!==undefined;
    const salt=changedPassword?crypto.randomBytes(16).toString('hex'):member.salt;
    const hash=changedPassword?pwHash(teamPassword(body.password),salt):member.password_hash;
    db.exec('BEGIN');
    try{
      db.prepare('UPDATE admin_team SET role=?,status=?,salt=?,password_hash=?,updated_at=? WHERE id=?')
        .run(role,status,salt,hash,new Date().toISOString(),member.id);
      revokeAdminSessions(member.id);
      if(changedPassword)adminMfa.clear(member.id);
      auditAdmin(req,'staff.update','admin',member.id,{before:{role:member.role,status:member.status},after:{role,status},changedPassword});
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return reply(res,200,{staff:adminRoles.publicAccount({...member,role,status})});
  }
  // ADMIN BUSINESS APPROVAL: decisions are human-reviewed, not auto-published.
  if(route==='/api/admin/businesses'&&method==='GET'){
    const status=u.searchParams.get('status')||'all';if(!['all','pending','approved','rejected','suspended'].includes(status))fail(400,'Invalid business status');
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:'b.*,u.email AS owner_email,u.email_verified AS owner_verified',
      from:'businesses b JOIN users u ON u.id=b.owner_id',
      filters:status==='all'?[]:[['b.status=?',status]],
      search:['b.name','u.email','b.contact_email'],
      order:'b.updated_at DESC,b.id DESC',defaultLimit:300
    });
    return reply(res,200,{businesses:rows.map(r=>({...businessPublic(r),ownerEmail:r.owner_email,
      ownerVerified:!!r.owner_verified,placeCount:ownerPlaces(r.id).length})),pagination});
  }
  const businessDecision=/^\/api\/admin\/businesses\/([a-f0-9-]{36})\/decision$/.exec(route);
  if(businessDecision&&method==='POST'){
    checkOrigin(req);const body=await jsonBody(req),status=body?.status;
    if(!['approved','rejected','suspended','pending'].includes(status))fail(400,'Invalid business decision');
    const note=validString(body?.note,1000,'Admin note');if(status==='rejected'&&!note)fail(400,'Rejection reason required');
    const business=db.prepare('SELECT b.*,u.email_verified FROM businesses b JOIN users u ON u.id=b.owner_id WHERE b.id=?').get(businessDecision[1]);
    if(!business)fail(404,'Business not found');
    if(status==='approved'&&!business.email_verified)fail(409,'Owner must verify their email first');
    db.prepare('UPDATE businesses SET status=?,admin_note=?,updated_at=? WHERE id=?').run(status,note,new Date().toISOString(),business.id);
    auditAdmin(req,'business.decision','business',business.id,{before:business.status,after:status});return reply(res,200,{business:businessPublic(db.prepare('SELECT * FROM businesses WHERE id=?').get(business.id))});
  }
  if(route==='/api/admin/business-submissions'&&method==='GET'){
    const status=u.searchParams.get('status')||'pending';if(!['all','draft','pending','approved','rejected'].includes(status))fail(400,'Invalid status');
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:'s.*,b.name AS business_name,b.status AS business_status',
      from:'business_submissions s JOIN businesses b ON b.id=s.business_id',
      filters:status==='all'?[]:[['s.status=?',status]],
      search:['b.name','s.place_slug',"json_extract(s.payload_json,'$.th')","json_extract(s.payload_json,'$.en')"],
      order:'s.updated_at DESC,s.id DESC',defaultLimit:300
    });
    return reply(res,200,{submissions:rows.map(r=>({...submissionPublic(r),businessName:r.business_name,
      businessStatus:r.business_status})),pagination});
  }
  const submissionDecision=/^\/api\/admin\/business-submissions\/([a-f0-9-]{36})\/decision$/.exec(route);
  if(submissionDecision&&method==='POST'){
    checkOrigin(req);const body=await jsonBody(req),status=body?.status;
    if(!['approved','rejected'].includes(status))fail(400,'Invalid decision');
    const note=validString(body?.note,1000,'Admin note');if(status==='rejected'&&!note)fail(400,'Rejection reason required');
    const record=db.prepare('SELECT * FROM business_submissions WHERE id=?').get(submissionDecision[1]);
    if(!record)fail(404,'Submission not found');if(record.status!=='pending')fail(409,'Only pending proposals can be reviewed');
    if(status==='approved')approveSubmission(record,note);
    else db.prepare("UPDATE business_submissions SET status='rejected',admin_note=?,reviewed_at=?,updated_at=? WHERE id=?").run(note,new Date().toISOString(),new Date().toISOString(),record.id);
    auditAdmin(req,'proposal.decision','submission',record.id,{action:record.action,after:status,placeId:record.place_slug});return reply(res,200,{submission:submissionPublic(db.prepare('SELECT * FROM business_submissions WHERE id=?').get(record.id))});
  }
  if(route==='/api/admin/auto-populate'&&method==='POST'){
    checkOrigin(req);
    const { run } = require('../scripts/auto_populate_places.js');
    const importedCount = run(db);
    const totalCount = db.prepare("SELECT count(*) AS n FROM places WHERE status='published'").get().n;
    return reply(res,200,{ok:true,importedCount,totalCount,message:'Auto-populated verified places across Thailand successfully'});
  }
  // The admin cookie is scoped to /api/admin. Private merchant images use this authenticated route.
  const adminPlaceImage=/^\/api\/admin\/place-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(route);
  if(adminPlaceImage&&method==='GET')return staticFile(req,res,{pathname:'/uploads/'+adminPlaceImage[1]},true);
  const adminBusinessImage=/^\/api\/admin\/business-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(route);
  if(adminBusinessImage&&method==='GET')return staticFile(req,res,{pathname:'/uploads/'+adminBusinessImage[1]},true);
  // Admin images must be requested under /api/admin so the admin-only cookie is sent.
  const adminReviewImage=/^\/api\/admin\/review-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(route);
  if(adminReviewImage&&method==='GET')return staticFile(req,res,{pathname:'/review-media/'+adminReviewImage[1]});
  const adminSafetyImage=/^\/api\/admin\/safety-media\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/.exec(route);
  if(adminSafetyImage&&['GET','HEAD'].includes(method)){
    requireAdmin(req);
    return staticFile(req,res,{pathname:'/safety-media/'+adminSafetyImage[1]},true);
  }
  if(route==='/api/admin/reviews'&&method==='GET'){
    const status=u.searchParams.get('status')||'pending';if(!['pending','approved','rejected','all'].includes(status))fail(400,'Invalid status');
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:'r.*,u.name,u.email,p.name_en AS place_name',
      from:'reviews r JOIN users u ON u.id=r.user_id JOIN places p ON p.slug=r.place_slug',
      filters:status==='all'?[]:[['r.status=?',status]],
      search:['p.name_en','p.name_th','u.name','r.text'],
      order:'r.updated_at DESC,r.id DESC',defaultLimit:300
    });
    return reply(res,200,{pagination,reviews:rows.map(r=>({...reviewPublic(r,true),email:r.email,placeName:r.place_name}))});
  }
  const mod=/^\/api\/admin\/reviews\/([a-f0-9-]{36})$/.exec(route);
  if(mod&&method==='PATCH'){
    checkOrigin(req);const b=await jsonBody(req);if(!['approved','rejected','pending'].includes(b?.status))fail(400,'Choose approved, rejected or pending');
    const before=db.prepare('SELECT status FROM reviews WHERE id=?').get(mod[1]);if(!before)fail(404,'Review not found');
    const result=db.prepare('UPDATE reviews SET status=?,moderated_at=? WHERE id=?').run(b.status,new Date().toISOString(),mod[1]);if(!result.changes)fail(404,'Review not found');
    auditAdmin(req,'review.moderate','review',mod[1],{before:before.status,after:b.status});return reply(res,200,{ok:true});
  }
  if(route==='/api/admin/audit'&&method==='GET'){
    // Authorization is enforced by requireAdmin() earlier in the request path.
    const rawLimit=u.searchParams.get('limit')||'50', rawBefore=u.searchParams.get('before')||'';
    if(!/^\d{1,3}$/.test(rawLimit)||Number(rawLimit)<1||Number(rawLimit)>100)fail(400,'Audit limit must be 1 to 100');
    if(rawBefore&&!/^\d{1,15}$/.test(rawBefore))fail(400,'Invalid audit cursor');
    const limit=Number(rawLimit),rows=rawBefore?
      db.prepare('SELECT * FROM audit_events WHERE id<? ORDER BY id DESC LIMIT ?').all(Number(rawBefore),limit):
      db.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT ?').all(limit);
    return reply(res,200,{events:rows.map(row=>({id:row.id,time:row.occurred_at,actorType:row.actor_type,actorId:row.actor_id,action:row.action,entityType:row.entity_type,entityId:row.entity_id,context:JSON.parse(row.context_json)})),nextCursor:rows.length===limit?rows.at(-1).id:null});
  }
  if(route==='/api/admin/places'&&method==='GET'){
    if(!['page','limit','q','status','province','freshness'].some(key=>u.searchParams.has(key)))return reply(res,200,{places:getAdmin.all().map(x=>rowToPlace(x,true))});
    const {rows,pagination}=readAdminPage(db,u.searchParams,adminPlaceQuery(u.searchParams));
    return reply(res,200,{places:rows.map(row=>rowToPlace(row,true)),pagination});
  }
  if(route==='/api/admin/places/export'&&method==='GET'){
    const rows=readAdminRows(db,u.searchParams,adminPlaceQuery(u.searchParams));
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Cache-Control':'no-store',
      'Content-Disposition':'attachment; filename="goaround-places.csv"'});
    return res.end(placeCsv(rows));
  }
  if(route==='/api/admin/places/bulk'&&method==='POST'){
    checkOrigin(req);
    const {action,ids}=await jsonBody(req);
    if(!['archive','restore'].includes(action)||!Array.isArray(ids)||!ids.length||ids.length>100||
       ids.some(id=>typeof id!=='string'||!/^[-a-z0-9]{1,65}$/.test(id))||new Set(ids).size!==ids.length)fail(400,'Choose up to 100 distinct places and a supported action');
    db.exec('BEGIN');
    try{
      const rows=ids.map(id=>getRow.get(id));
      if(rows.some(row=>!row))fail(404,'One or more places were not found');
      if(action==='restore'&&rows.some(row=>row.status!=='archived'))fail(409,'Only archived places can be restored');
      const changes=action==='archive'?rows.filter(row=>row.status!=='archived'):rows;
      const now=new Date().toISOString();
      for(const row of changes)updatePlaceState(req,row,action,now);
      db.exec('COMMIT');
      return reply(res,200,{changed:changes.length});
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(route==='/api/admin/places/import'&&method==='POST'){
    checkOrigin(req);
    const {places}=await jsonBody(req);
    if(!Array.isArray(places)||!places.length||places.length>100||
       places.some(row=>!row||typeof row.id!=='string'||!/^[-a-z0-9]{1,65}$/.test(row.id)||osmPlaces.ID_PATTERN.test(row.id))||
       new Set(places.map(row=>row.id)).size!==places.length)fail(400,'Provide 1 to 100 drafts with distinct place IDs');
    const input=places.map(row=>[row.id,normalizeAdminPlace({...row,status:'draft'},null)]);
    db.exec('BEGIN');
    try{
      if(input.some(([id])=>getRow.get(id)))fail(409,'A place ID already exists; no rows were imported');
      for(const [id,place] of input){
        saveNew(place,id);
        auditAdmin(req,'place.import','place',id,{after:placeAuditSummary(getRow.get(id))});
      }
      db.exec('COMMIT');
      return reply(res,201,{imported:input.length});
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(route==='/api/admin/uploads'&&method==='POST'){checkOrigin(req);return reply(res,201,uploadImage(await jsonBody(req)));}
  if(route==='/api/admin/places'&&method==='POST'){
    checkOrigin(req);const place=storeAdminPlace(req,await jsonBody(req));
    return reply(res,201,{place});
  }
  const m=/^\/api\/admin\/places\/([a-z0-9-]{1,65})$/.exec(route);
  if(m&&method==='PUT'){
    checkOrigin(req);
    const body=await jsonBody(req),prev=getRow.get(m[1]);if(!prev)fail(404,'Place not found');
    const place=storeAdminPlace(req,body,prev);
    return reply(res,200,{place});
  }
  const mArchive=/^\/api\/admin\/places\/([a-z0-9-]{1,65})\/archive$/.exec(route);
  if(mArchive&&method==='POST'){
    checkOrigin(req);requireAdmin(req);const prev=getRow.get(mArchive[1]);if(!prev)fail(404,'Place not found');
    updatePlaceState(req,prev,'archive',new Date().toISOString());
    return reply(res,200,{ok:true,place:rowToPlace(getRow.get(mArchive[1]),true)});
  }
  const mRestore=/^\/api\/admin\/places\/([a-z0-9-]{1,65})\/restore$/.exec(route);
  if(mRestore&&method==='POST'){
    checkOrigin(req);requireAdmin(req);const prev=getRow.get(mRestore[1]);if(!prev)fail(404,'Place not found');
    updatePlaceState(req,prev,'restore',new Date().toISOString());
    return reply(res,200,{ok:true,place:rowToPlace(getRow.get(mRestore[1]),true)});
  }
  if(route==='/api/admin/places/check-duplicates'&&method==='POST'){
    checkOrigin(req);requireAdmin(req);
    const b=await jsonBody(req);
    const nameEn=(b.nameEn||b.en||'').trim().toLowerCase();
    const nameTh=(b.nameTh||b.th||'').trim().toLowerCase();
    const lat=b.lat!=null&&b.lat!==''?Number(b.lat):null;
    const lon=b.lon!=null&&b.lon!==''?Number(b.lon):null;
    const excludeSlug=b.excludeSlug||b.id||'';
    const all=getAdmin.all();
    const matches=[];
    for(const p of all){
      if(p.slug===excludeSlug)continue;
      const pEn=(p.name_en||'').trim().toLowerCase();
      const pTh=(p.name_th||'').trim().toLowerCase();
      const reasons=[];
      if(nameEn&&pEn&&(nameEn===pEn||(nameEn.length>=4&&pEn.includes(nameEn))||(pEn.length>=4&&nameEn.includes(pEn)))){
        reasons.push('ชื่อภาษาอังกฤษตรงกันหรือใกล้เคียง');
      }
      if(nameTh&&pTh&&(nameTh===pTh||(nameTh.length>=4&&pTh.includes(nameTh))||(pTh.length>=4&&nameTh.includes(pTh)))){
        reasons.push('ชื่อภาษาไทยตรงกันหรือใกล้เคียง');
      }
      if(lat!==null&&lon!==null&&p.lat!==null&&p.lon!==null){
        const distKm=kmBetween(lat,lon,p.lat,p.lon);
        if(distKm<=0.15){
          reasons.push(`พิกัดใกล้เคียงกันมาก (ห่าง ${(distKm*1000).toFixed(0)} ม.)`);
        }
      }
      if(reasons.length>0){
        matches.push({id:p.slug,en:p.name_en,th:p.name_th,locEn:p.location_en,status:p.status,reasons});
      }
    }
    return reply(res,200,{duplicates:matches});
  }
  if(route==='/api/admin/places/duplicates'&&method==='GET'){
    requireAdmin(req);
    const all=getAdmin.all();
    const pairs=[];
    for(let i=0;i<all.length;i++){
      for(let j=i+1;j<all.length;j++){
        const p1=all[i],p2=all[j];
        const p1En=(p1.name_en||'').trim().toLowerCase(),p2En=(p2.name_en||'').trim().toLowerCase();
        const p1Th=(p1.name_th||'').trim().toLowerCase(),p2Th=(p2.name_th||'').trim().toLowerCase();
        const reasons=[];
        if(p1En&&p2En&&p1En===p2En)reasons.push('ชื่อภาษาอังกฤษเหมือนกันเป๊ะ');
        if(p1Th&&p2Th&&p1Th===p2Th)reasons.push('ชื่อภาษาไทยเหมือนกันเป๊ะ');
        if(p1.lat!==null&&p1.lon!==null&&p2.lat!==null&&p2.lon!==null){
          const d=kmBetween(p1.lat,p1.lon,p2.lat,p2.lon);
          if(d<=0.15)reasons.push(`พิกัดใกล้กันมาก (ห่าง ${(d*1000).toFixed(0)} ม.)`);
        }
        if(reasons.length>0){
          pairs.push({
            place1:{id:p1.slug,en:p1.name_en,th:p1.name_th,locEn:p1.location_en,status:p1.status},
            place2:{id:p2.slug,en:p2.name_en,th:p2.name_th,locEn:p2.location_en,status:p2.status},
            reasons
          });
        }
      }
    }
    return reply(res,200,{pairs,totalPairs:pairs.length});
  }
  if(m&&method==='GET'){
    const row=getRow.get(m[1]);
    if(!row)fail(404,'Place not found');
    return reply(res,200,{place:rowToPlace(row,true)});
  }
  if(m&&method==='DELETE'){
    checkOrigin(req);const prev=getRow.get(m[1]);if(!prev)fail(404,'Place not found');
    if(!db.prepare('DELETE FROM places WHERE slug=?').run(m[1]).changes)fail(404,'Place not found');
    auditAdmin(req,'place.delete','place',m[1],{before:placeAuditSummary(prev)});
    return reply(res,200,{ok:true});
  }
  if(route==='/api/admin/safety-reports'&&method==='GET'){
    const status=u.searchParams.get('status')||'all';
    if(!['all','pending','verified','rejected','resolved'].includes(status))fail(400,'Invalid status');
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:'s.*,u.name AS user_name,u.email AS user_email',
      from:'travel_safety_reports s JOIN users u ON u.id=s.user_id',
      filters:status==='all'?[]:[['s.status=?',status]],
      search:['s.title','s.description','s.location_name','u.name'],
      order:'s.updated_at DESC,s.id DESC',defaultLimit:200
    });
    return reply(res,200,{pagination,reports:rows.map(r=>({id:r.id,userId:r.user_id,userName:r.user_name,userEmail:r.user_email,category:r.category,title:r.title,description:r.description,locationName:r.location_name,lat:r.lat,lon:r.lon,photo:r.photo,status:r.status,adminNote:r.admin_note,createdAt:r.created_at,updatedAt:r.updated_at}))});
  }
  const adminSafetyMatch=/^\/api\/admin\/safety-reports\/([a-f0-9-]{36})$/.exec(route);
  if(adminSafetyMatch&&method==='PATCH'){
    checkOrigin(req);const b=await jsonBody(req);
    const status=validString(b?.status,20,'Status',{required:true});
    if(!['pending','verified','rejected','resolved'].includes(status))fail(400,'Invalid status');
    const note=validString(b?.adminNote||b?.admin_note||'',1000,'Admin note');
    const before=db.prepare('SELECT status FROM travel_safety_reports WHERE id=?').get(adminSafetyMatch[1]);
    if(!before)fail(404,'Safety report not found');
    const now=new Date().toISOString();
    db.prepare('UPDATE travel_safety_reports SET status=?,admin_note=?,updated_at=? WHERE id=?').run(status,note,now,adminSafetyMatch[1]);
    auditAdmin(req,'safety_report.decision','safety_report',adminSafetyMatch[1],{before:before.status,after:status});
    return reply(res,200,{ok:true,status});
  }
  if(route==='/api/admin/stats'&&method==='GET'){
    const totalUsers=db.prepare('SELECT count(*) AS n FROM users').get().n;
    const totalPlaces=db.prepare('SELECT count(*) AS n FROM places').get().n;
    const publishedPlaces=db.prepare("SELECT count(*) AS n FROM places WHERE status='published'").get().n;
    const smePlaces=db.prepare("SELECT count(*) AS n FROM places WHERE is_sme=1 AND status='published'").get().n;
    const totalReviews=db.prepare('SELECT count(*) AS n FROM reviews').get().n;
    const pendingReviews=db.prepare("SELECT count(*) AS n FROM reviews WHERE status='pending'").get().n;
    const pendingSubmissions=db.prepare("SELECT count(*) AS n FROM business_submissions WHERE status='pending'").get().n;
    const pendingSafety=db.prepare("SELECT count(*) AS n FROM travel_safety_reports WHERE status='pending'").get().n;
    const verifiedSafety=db.prepare("SELECT count(*) AS n FROM travel_safety_reports WHERE status='verified'").get().n;
    const totalItineraries=db.prepare('SELECT count(*) AS n FROM user_itineraries').get().n;
    const categories=db.prepare("SELECT category, count(*) AS count FROM places WHERE status='published' GROUP BY category").all();
    return reply(res,200,{
      stats:{
        totalUsers,totalPlaces,publishedPlaces,smePlaces,
        totalReviews,pendingReviews,pendingSubmissions,
        pendingSafetyReports:pendingSafety,verifiedSafetyReports:verifiedSafety,
        totalItineraries,categories
      }
    });
  }
  if(route==='/api/admin/users'&&method==='GET'){
    const status=u.searchParams.get('status')||'all';
    if(!['all','active','suspended'].includes(status))fail(400,'Invalid user status');
    const {rows,pagination}=readAdminPage(db,u.searchParams,{
      select:`u.id, u.name, u.email, u.email_verified, u.status, u.created_at, u.provider,
             (SELECT count(*) FROM reviews r WHERE r.user_id=u.id) AS review_count,
             (SELECT count(*) FROM user_itineraries i WHERE i.user_id=u.id) AS itinerary_count,
             (SELECT count(*) FROM travel_safety_reports s WHERE s.user_id=u.id) AS safety_count`,
      from:'users u',filters:status==='all'?[]:[['u.status=?',status]],
      search:['u.name','u.email'],order:'u.created_at DESC,u.id DESC',defaultLimit:200
    });
    return reply(res,200,{
      pagination,users:rows.map(r=>({
        id:r.id,name:r.name,email:r.email,emailVerified:!!r.email_verified,provider:r.provider,
        status:r.status||'active',createdAt:r.created_at,
        reviewCount:r.review_count,itineraryCount:r.itinerary_count,safetyReportCount:r.safety_count
      }))
    });
  }
  const adminUserStatus=/^\/api\/admin\/users\/([a-f0-9-]{36})\/status$/.exec(route);
  if(adminUserStatus&&method==='PATCH'){
    checkOrigin(req);const b=await jsonBody(req);
    const status=validString(b?.status,20,'Status',{required:true});
    if(!['active','suspended'].includes(status))fail(400,'Status must be active or suspended');
    const user=db.prepare('SELECT id,status FROM users WHERE id=?').get(adminUserStatus[1]);
    if(!user)fail(404,'User not found');
    db.prepare('UPDATE users SET status=? WHERE id=?').run(status,user.id);
    auditAdmin(req,'user.status','user',user.id,{before:user.status,after:status,note:b?.note||''});
    return reply(res,200,{ok:true,status});
  }
  if(route==='/api/admin/campaigns'&&method==='GET'){
    const rows=db.prepare(`SELECT c.*,
      (SELECT count(*) FROM campaign_events e WHERE e.campaign_id=c.id AND e.event_type='impression') AS impressions,
      (SELECT count(*) FROM campaign_events e WHERE e.campaign_id=c.id AND e.event_type='click') AS clicks
      FROM campaigns c ORDER BY c.priority DESC,c.updated_at DESC LIMIT 100`).all();
    return reply(res,200,{campaigns:rows.map(c=>({
      id:c.id,title:c.title,subtitle:c.subtitle,bannerUrl:c.banner_url,
      targetPlaceSlug:c.target_place_slug,targetUrl:c.target_url,
      category:c.category,region:c.region,badge:c.badge,
      startDate:c.start_date,endDate:c.end_date,status:c.status,
      priority:c.priority,impressions:c.impressions,clicks:c.clicks,createdAt:c.created_at,updatedAt:c.updated_at
    }))});
  }
  if(route==='/api/admin/campaigns'&&method==='POST'){
    checkOrigin(req);
    const {title,subtitle,bannerUrl,targetPlaceSlug,targetUrl,category,region,badge,startDate,endDate,status,priority}=campaignInput(await jsonBody(req));
    const id=crypto.randomUUID(),now=new Date().toISOString();
    db.prepare(`
      INSERT INTO campaigns(id,title,subtitle,banner_url,target_place_slug,target_url,category,region,badge,start_date,end_date,status,priority,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(id,title,subtitle,bannerUrl,targetPlaceSlug,targetUrl,category,region,badge,startDate,endDate,status,priority,now,now);
    auditAdmin(req,'campaign.create','campaign',id,{title,status});
    return reply(res,201,{campaign:db.prepare('SELECT * FROM campaigns WHERE id=?').get(id)});
  }
  const adminCampaignMatch=/^\/api\/admin\/campaigns\/([a-f0-9-]{36})$/.exec(route);
  if(adminCampaignMatch){
    if(method==='PUT'){
      checkOrigin(req);
      const {title,subtitle,bannerUrl,targetPlaceSlug,targetUrl,category,region,badge,startDate,endDate,status,priority}=campaignInput(await jsonBody(req));
      const now=new Date().toISOString();
      const resUpdate=db.prepare(`
        UPDATE campaigns SET title=?,subtitle=?,banner_url=?,target_place_slug=?,target_url=?,category=?,region=?,badge=?,start_date=?,end_date=?,status=?,priority=?,updated_at=?
        WHERE id=?
      `).run(title,subtitle,bannerUrl,targetPlaceSlug,targetUrl,category,region,badge,startDate,endDate,status,priority,now,adminCampaignMatch[1]);
      if(!resUpdate.changes)fail(404,'Campaign not found');
      auditAdmin(req,'campaign.update','campaign',adminCampaignMatch[1],{title,status});
      return reply(res,200,{campaign:db.prepare('SELECT * FROM campaigns WHERE id=?').get(adminCampaignMatch[1])});
    }
    if(method==='DELETE'){
      checkOrigin(req);
      const resDel=db.prepare('DELETE FROM campaigns WHERE id=?').run(adminCampaignMatch[1]);
      if(!resDel.changes)fail(404,'Campaign not found');
      auditAdmin(req,'campaign.delete','campaign',adminCampaignMatch[1]);
      return reply(res,200,{ok:true});
    }
  }
  if(route==='/api/admin/sme-stats'&&method==='GET'){
    const topSme=db.prepare(`
      SELECT p.slug, p.name_en, p.name_th, p.sme_type, p.spotlight_badge,
             SUM(CASE WHEN e.event_type='sme_impression' THEN 1 ELSE 0 END) AS impressions,
             SUM(CASE WHEN e.event_type='view' THEN 1 ELSE 0 END) AS views,
             SUM(CASE WHEN e.event_type='direction' THEN 1 ELSE 0 END) AS directions,
             SUM(CASE WHEN e.event_type='add_trip' THEN 1 ELSE 0 END) AS trip_adds,
             SUM(CASE WHEN e.event_type IN ('phone','line','website') THEN 1 ELSE 0 END) AS contacts,
              SUM(CASE WHEN e.event_type='phone' THEN 1 ELSE 0 END) AS phone,
              SUM(CASE WHEN e.event_type='line' THEN 1 ELSE 0 END) AS line,
              SUM(CASE WHEN e.event_type='website' THEN 1 ELSE 0 END) AS website
      FROM places p
      LEFT JOIN place_events e ON e.place_slug=p.slug
      WHERE p.is_sme=1 AND p.status='published'
      GROUP BY p.slug
      ORDER BY (views + directions*2 + trip_adds*3) DESC
      LIMIT 100
    `).all();
    const eventTotals=db.prepare('SELECT event_type,count(*) AS count FROM place_events GROUP BY event_type').all();
    const smeTotals=db.prepare(`
      SELECT e.event_type,count(*) AS count FROM place_events e JOIN places p ON p.slug=e.place_slug
      WHERE p.is_sme=1 AND p.status='published' GROUP BY e.event_type
    `).all();
    const mapTotals=db.prepare(`
      SELECT e.event_type,count(*) AS count FROM place_events e
      WHERE e.place_slug GLOB 'osm-*' GROUP BY e.event_type
    `).all();
    const totalsOf=rows=>Object.fromEntries(rows.map(row=>[row.event_type,row.count]));
    return reply(res,200,{
      smeStats:topSme.map(r=>({
        slug:r.slug,nameEn:r.name_en,nameTh:r.name_th,smeType:r.sme_type,
        spotlightBadge:r.spotlight_badge,impressions:r.impressions||0,
        views:r.views||0,directions:r.directions||0,tripAdds:r.trip_adds||0,contacts:r.contacts||0,
        contactCounts:{phone:r.phone||0,line:r.line||0,website:r.website||0}
      })),
      totals:totalsOf(eventTotals),smeTotals:totalsOf(smeTotals),mapTotals:totalsOf(mapTotals)
    });
  }
  fail(404,'Unknown API endpoint');
}
function staticFile(req,res,u,adminImageAccess=false){
  if(!['GET','HEAD'].includes(req.method))fail(405,'Method not allowed');
  let filePath,ext;
  if(u.pathname.startsWith('/review-media/')){
    if(!/^\/review-media\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(u.pathname))fail(404,'Not found');
    const fileName=path.basename(u.pathname);if(!reviewFileAccess(req,fileName))fail(404,'Not found');
    filePath=path.join(REVIEW_UPLOADS,fileName);
  } else if(u.pathname.startsWith('/safety-media/')){
    if(!/^\/safety-media\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(u.pathname))fail(404,'Not found');
    const fileName=path.basename(u.pathname);
    if(!adminImageAccess){
      const owner=db.prepare('SELECT owner_id FROM safety_media WHERE filename=?').get(fileName);
      const user=userSession(req);
      if(!user||user.status==='suspended'||owner?.owner_id!==user.id)fail(404,'Not found');
    }
    filePath=path.join(SAFETY_UPLOADS,fileName);
  } else if(u.pathname.startsWith('/uploads/')){
    if(!/^\/uploads\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/.test(u.pathname))fail(404,'Not found');
    const filename=path.basename(u.pathname);
    // All non-published image files are private (including Admin uploads), not just merchant uploads.
    // The Admin uses a scoped /api/admin/place-media/ route for private preview images.
    if(!adminImageAccess){
      const merchantMedia=db.prepare('SELECT business_id FROM business_media WHERE filename=?').get(filename);
      const published=db.prepare("SELECT 1 FROM places WHERE status='published' AND (cover=? OR instr(gallery_json,?)>0) LIMIT 1").get(u.pathname,JSON.stringify(u.pathname).slice(1,-1));
      // Tommy: photos on an approved SME shop page are public too
      const onShopPage=!published&&shopPages.hasPublishedImage(u.pathname);
      if(!published&&!onShopPage){
        const user=userSession(req),biz=user&&businessOf(user.id);
        if(!merchantMedia||biz?.id!==merchantMedia.business_id)fail(404,'Not found');
      }
    }
    filePath=path.join(UPLOADS,filename);
  } else {
    const route=u.pathname==='/'?'index.html':u.pathname==='/admin'?'admin.html':u.pathname.replace(/^\//,'');
    if(route==='index.html'&&(u.searchParams.has('verify')||u.searchParams.has('reset'))){
      const name=u.searchParams.has('verify')?'verify':'reset';
      const link=new URLSearchParams({[name]:u.searchParams.get(name)});
      res.writeHead(302,{Location:'/forgot-password.html?'+link,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
      return res.end();
    }
    if((route==='preview.html'||route==='frontend/auth/preview.html')&&!canViewPreview(req))fail(404,'Not found');
    if(PAGE_FILES[route])filePath=path.resolve(ROOT,PAGE_FILES[route]);
    else if(route.startsWith('trips/')&&guides.has(route.slice('trips/'.length)))filePath=path.resolve(ROOT,'frontend/planner/guides.html');
    else if(/^shop\/[-a-z0-9]{1,65}$/.test(route))filePath=path.resolve(ROOT,'frontend/shop/shop.html'); // Tommy: SME shop page
    else if(/^assets\/[a-z0-9_.-]+\.(?:webp|png|svg|jpg)$/.test(route)||/^assets\/places\/[a-z0-9-]+\.webp$/.test(route))filePath=path.resolve(ROOT,route);
    else if(/^(?:frontend\/(?:admin|auth|business|planner|traveler)\/[a-zA-Z0-9_.-]+)$/.test(route))filePath=path.resolve(ROOT,route);
    else fail(404,'Not found');
  }
  if(!fs.existsSync(filePath)||!fs.statSync(filePath).isFile())fail(404,'Not found');
  ext=path.extname(filePath).toLowerCase();res.writeHead(200,{'Content-Type':mime[ext]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':adminImageAccess||u.pathname.startsWith('/safety-media/')?'private, no-store':u.pathname.startsWith('/uploads/')?'no-store':ext==='.html'||ext==='.js'||ext==='.css'||ext==='.webmanifest'?'no-cache':'public, max-age=3600'});
  if(req.method==='HEAD')return res.end();fs.createReadStream(filePath).pipe(res);
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  if(deployment.publicMode){
    res.setHeader('Strict-Transport-Security','max-age=86400');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
  }
  try{checkHost(req);const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/'))await api(req,res,url);else staticFile(req,res,url);}
  catch(error){const status=error.status||500;if(status===500)console.error('[server error]',error);if(!res.headersSent)reply(res,status,{error:status===500?'Server error':error.message});else res.end();}
});
function listen(port,remaining=12){
 server.once('error',err=>{if(err.code==='EADDRINUSE'&&remaining>0)listen(port+1,remaining-1);else{console.error('Cannot start:',err.message);process.exitCode=1;}});
 server.listen(port,'127.0.0.1',()=>{
   console.log('');console.log(`[READY] unfold v2.7  http://127.0.0.1:${server.address().port}/`);
   console.log(`[ADMIN] http://127.0.0.1:${server.address().port}/admin.html`);
   console.log(`[BUSINESS] http://127.0.0.1:${server.address().port}/business.html`);
   console.log(`[DATA]  ${DATA}`);
   if(!db.prepare('SELECT id FROM admins WHERE id=1').get()){
     console.log('');console.log('[FIRST TIME SETUP] Enter this code in the Admin setup page:');console.log(`  ${SETUP_TOKEN}`);
   }
   const localFacebook=facebookAuth.enabled&&Boolean(facebookAuth.localHost);
   const openHost=previewEnabled||googleAuth.clientId()||localFacebook?'localhost':'127.0.0.1';
   if(googleAuth.clientId())console.log(`[GOOGLE] Sign in with Google is ON — use http://localhost:${server.address().port}/`);
   if(localFacebook){
     const activeHost='localhost:'+server.address().port;
     console.log(facebookAuth.localHost===activeHost?
       '[FACEBOOK] Local sign-in is ON — use http://'+activeHost+'/login.html':
       '[FACEBOOK] Set PORT to match TRAVAL_FACEBOOK_LOCAL_URL to enable local sign-in.');
   }
   if(deployment.publicMode)console.log('[STAGING] '+deployment.publicUrl);
   console.log('Press Ctrl+C to stop.');
   if(process.platform==='win32'&&!deployment.publicMode&&process.env.UNFOLD_NO_BROWSER!=='1'){
     const {execFile}=require('node:child_process');
     execFile('cmd.exe',['/d','/c',`start "" "http://${openHost}:${server.address().port}/${previewEnabled?'login.html':''}"`],{windowsHide:true},(err)=>{if(err)console.log('Open the URL above manually in your browser.');});
   }
 });
}
if(require.main===module){const arg=Number(process.env.PORT||5173);listen(Number.isInteger(arg)&&arg>=0&&arg<65536?arg:5173,process.env.PORT?0:12);}
module.exports={server,db,listen,DATA}; // Tommy: DATA exported for scripts/osm/import_osm_places.js
