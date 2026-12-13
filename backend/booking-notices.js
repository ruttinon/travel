'use strict';

function createBookingNotices(db){
  db.exec([
    "CREATE TABLE IF NOT EXISTS booking_events (",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "request_id TEXT NOT NULL REFERENCES booking_requests(id) ON DELETE CASCADE,",
    "audience TEXT NOT NULL CHECK(audience IN ('branch','guest')),",
    "kind TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,",
    "UNIQUE(request_id,kind));",
    "CREATE TABLE IF NOT EXISTS booking_notice_reads (",
    "event_id INTEGER NOT NULL REFERENCES booking_events(id) ON DELETE CASCADE,",
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(event_id,user_id));"
  ].join(' '));

  const add=db.prepare('INSERT INTO booking_events(request_id,audience,kind,reason,created_at) VALUES(?,?,?,?,?)');
  const expired=db.prepare([
    "INSERT OR IGNORE INTO booking_events(request_id,audience,kind,created_at)",
    "SELECT r.id,'guest','expired',s.starts_at FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id",
    "WHERE r.user_id=? AND r.status='pending' AND s.starts_at<=?"
  ].join(' '));
  const accessible=[
    'FROM booking_events e JOIN booking_requests r ON r.id=e.request_id',
    'JOIN booking_slots s ON s.id=r.slot_id JOIN places p ON p.slug=s.place_slug',
    'LEFT JOIN booking_notice_reads seen ON seen.event_id=e.id AND seen.user_id=?',
    "WHERE ((e.audience='guest' AND r.user_id=?) OR (e.audience='branch' AND p.status='published' AND EXISTS (",
    'SELECT 1 FROM place_owners o JOIN businesses b ON b.id=o.business_id',
    'LEFT JOIN branch_staff t ON t.place_slug=o.place_slug AND t.business_id=o.business_id AND t.user_id=?',
    'WHERE o.place_slug=s.place_slug AND o.business_id=s.business_id',
    "AND b.status='approved' AND (b.owner_id=? OR t.role IS NOT NULL))))"
  ].join(' ');
  const counts=db.prepare([
    "SELECT count(*) AS total,count(*) FILTER (WHERE seen.event_id IS NULL) AS unread,",
    "count(*) FILTER (WHERE seen.event_id IS NULL AND e.audience='branch') AS unreadBranch,",
    'coalesce(max(e.id),0) AS through',accessible
  ].join(' '));
  const details=db.prepare([
    'SELECT e.id,e.audience,e.kind,e.reason,e.created_at AS createdAt,',
    's.title,s.place_slug AS placeId,coalesce(nullif(p.name_th,\'\'),p.name_en) AS placeName,',
    'seen.event_id IS NOT NULL AS read',accessible,
    'ORDER BY e.created_at DESC,e.id DESC LIMIT ? OFFSET ?'
  ].join(' '));
  const readOne=db.prepare('INSERT OR IGNORE INTO booking_notice_reads(event_id,user_id) SELECT e.id,? '+accessible+' AND e.id=?');
  const readThrough=db.prepare('INSERT OR IGNORE INTO booking_notice_reads(event_id,user_id) SELECT e.id,? '+accessible+' AND e.id<=? AND seen.event_id IS NULL');
  const accessArgs=userId=>[userId,userId,userId,userId];

  // Older pending requests still belong in the branch's inbox after upgrade.
  db.prepare([
    'INSERT OR IGNORE INTO booking_events(request_id,audience,kind,created_at)',
    "SELECT r.id,'branch','requested',r.created_at FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id",
    "WHERE r.status='pending' AND s.starts_at>?"
  ].join(' ')).run(new Date().toISOString());

  function record(requestId,audience,kind,time,reason=''){
    add.run(requestId,audience,kind,reason,time);
  }

  function list(userId,params,fail){
    const requested=Number(params.get('page')||1);
    if(!Number.isSafeInteger(requested)||requested<1)fail(400,'หมายเลขหน้าไม่ถูกต้อง');
    expired.run(userId,new Date().toISOString());
    const bindings=accessArgs(userId);
    const {total,unread,unreadBranch,through}=counts.get(...bindings);
    if(params.get('summary')==='1')return {unread,unreadBranch,through};
    const limit=20,pages=Math.max(1,Math.ceil(total/limit)),page=Math.min(requested,pages);
    const notices=details.all(...bindings,limit,(page-1)*limit)
      .map(item=>({...item,read:!!item.read}));
    return {notices,unread,through,pagination:{page,pages,total}};
  }

  function markRead(userId,body,fail){
    const id=body?.id,through=body?.through;
    if((id===undefined)===(through===undefined))fail(400,'เลือกรายการที่ต้องการอ่าน');
    const value=id??through;
    if(!Number.isSafeInteger(value)||value<1)fail(400,'หมายเลขแจ้งเตือนไม่ถูกต้อง');
    (id===undefined?readThrough:readOne).run(userId,...accessArgs(userId),value);
  }

  return {record,list,markRead};
}

module.exports={createBookingNotices};
