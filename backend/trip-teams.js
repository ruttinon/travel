'use strict';

const crypto = require('node:crypto');
const {comparePlans} = require('./trip-team-plans.js');

function createTripTeams(db, {fail, findPlaces, tripSummary, readBudget, saveGroups, addStop}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trip_team_members (
      trip_id TEXT NOT NULL REFERENCES user_itineraries(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (trip_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS trip_team_by_user ON trip_team_members(user_id, trip_id);
    CREATE TABLE IF NOT EXISTS trip_team_invites (
      trip_id TEXT PRIMARY KEY REFERENCES user_itineraries(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trip_team_proposals (
      trip_id TEXT NOT NULL REFERENCES user_itineraries(id) ON DELETE CASCADE,
      place_id TEXT NOT NULL,
      proposed_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, place_id)
    );
    CREATE TABLE IF NOT EXISTS trip_team_votes (
      trip_id TEXT NOT NULL REFERENCES user_itineraries(id) ON DELETE CASCADE,
      place_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (trip_id, place_id, user_id)
    );
  `);

  const hash = token => crypto.createHash('sha256').update(token).digest('hex');
  const now = () => Math.floor(Date.now()/1000);

  function roomFor(tripId, userId, ownerOnly = false) {
    const trip = db.prepare(`
      SELECT i.*, u.name AS owner_name
      FROM user_itineraries i JOIN users u ON u.id = i.user_id AND u.status = 'active'
      WHERE i.id = ? AND (i.user_id = ? OR EXISTS (
        SELECT 1 FROM trip_team_members m WHERE m.trip_id = i.id AND m.user_id = ?
      ))
    `).get(tripId, userId, userId);
    if (!trip) fail(404, 'ไม่พบห้องจัดทริป');
    if (ownerOnly && trip.user_id !== userId) fail(403, 'เจ้าของทริปจัดการส่วนนี้ได้');
    return trip;
  }

  function list(userId) {
    const trips = db.prepare(`
      SELECT i.id, i.title, i.days, i.start_date AS startDate, i.user_id AS ownerId, u.name AS ownerName
      FROM user_itineraries i JOIN users u ON u.id = i.user_id AND u.status = 'active'
      WHERE i.user_id = ? OR EXISTS (
        SELECT 1 FROM trip_team_members m WHERE m.trip_id = i.id AND m.user_id = ?
      )
      ORDER BY i.updated_at DESC LIMIT 100
    `).all(userId,userId);
    return trips.map(({ownerId,...item}) => ({...item,isOwner:ownerId === userId}));
  }

  function board(tripId, userId) {
    const trip = roomFor(tripId, userId);
    const isOwner = trip.user_id === userId;
    const groups = JSON.parse(trip.days_json);
    const planned = new Set(groups.flat());
    const proposals = db.prepare('SELECT place_id FROM trip_team_proposals WHERE trip_id = ? ORDER BY proposed_at, place_id').all(tripId);
    const placeIds = [...new Set([...planned, ...proposals.map(p => p.place_id)])];
    const places = findPlaces(placeIds);
    const tallies = new Map(db.prepare(`
      SELECT v.place_id, COUNT(*) AS votes, MAX(v.user_id = ?) AS voted
      FROM trip_team_votes v JOIN users u ON u.id = v.user_id AND u.status = 'active'
      WHERE v.trip_id = ? GROUP BY v.place_id
    `).all(userId,tripId).map(row => [row.place_id, row]));

    const card = id => {
      const place = places.get(id);
      if (!place) return [];
      const tally = tallies.get(id);
      return [{
        id, th:place.th, en:place.en, locTh:place.locTh, locEn:place.locEn,
        lat:place.lat, lon:place.lon, priceFrom:place.priceFrom ?? null, currency:place.currency || 'THB',
        votes:tally?.votes || 0, voted:!!tally?.voted
      }];
    };

    const members = db.prepare(`
      SELECT u.id, u.name FROM trip_team_members m JOIN users u ON u.id = m.user_id
      WHERE m.trip_id = ? AND u.status = 'active' ORDER BY u.name, u.id
    `).all(tripId);
    const invite = isOwner
      ? db.prepare('SELECT expires_at FROM trip_team_invites WHERE trip_id = ? AND expires_at > ?').get(tripId,now())
      : null;

    return {
      trip:{id:trip.id,title:trip.title,startDate:trip.start_date,travelMode:trip.travel_mode,
        days:groups.map(group => group.flatMap(card)),budgetSummary:tripSummary(trip)},
      isOwner, userId, ownerName:trip.owner_name, members,
      options:proposals.filter(p => !planned.has(p.place_id)).flatMap(p => card(p.place_id)).sort((a,b) => b.votes-a.votes),
      inviteExpiresAt:invite ? new Date(invite.expires_at*1000).toISOString() : null
    };
  }

  function createInvite(tripId, userId) {
    roomFor(tripId,userId,true);
    const token = crypto.randomBytes(32).toString('base64url');
    const expiry = now()+7*24*60*60;
    db.prepare(`
      INSERT INTO trip_team_invites(trip_id,token_hash,expires_at) VALUES(?,?,?)
      ON CONFLICT(trip_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at
    `).run(tripId,hash(token),expiry);
    return {url:'/trip-team.html#invite='+token,expiresAt:new Date(expiry*1000).toISOString()};
  }

  function revokeInvite(tripId, userId) {
    roomFor(tripId,userId,true);
    db.prepare('DELETE FROM trip_team_invites WHERE trip_id = ?').run(tripId);
  }

  function join(token, userId) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail(400,'ลิงก์ชวนไม่ถูกต้อง');
    const room = db.prepare(`
      SELECT i.id, i.user_id
      FROM trip_team_invites v JOIN user_itineraries i ON i.id = v.trip_id
      JOIN users u ON u.id = i.user_id AND u.status = 'active'
      WHERE v.token_hash = ? AND v.expires_at > ?
    `).get(hash(token),now());
    if (!room) fail(404,'ลิงก์ชวนหมดอายุหรือถูกปิดแล้ว');
    if (room.user_id !== userId) {
      db.prepare('INSERT OR IGNORE INTO trip_team_members(trip_id,user_id) VALUES(?,?)').run(room.id,userId);
    }
    return room.id;
  }

  function removeMember(tripId, userId, memberId) {
    const trip = roomFor(tripId,userId);
    if (memberId === trip.user_id || (userId !== trip.user_id && memberId !== userId)) fail(403,'จัดการสมาชิกคนนี้ไม่ได้');
    db.exec('BEGIN');
    try {
      const result = db.prepare('DELETE FROM trip_team_members WHERE trip_id = ? AND user_id = ?').run(tripId,memberId);
      if (result.changes) {
        db.prepare('DELETE FROM trip_team_votes WHERE trip_id = ? AND user_id = ?').run(tripId,memberId);
        if (userId === trip.user_id) db.prepare('DELETE FROM trip_team_invites WHERE trip_id = ?').run(tripId);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function putProposal(tripId, userId, placeId) {
    const trip = roomFor(tripId,userId);
    if (!findPlaces([placeId]).has(placeId)) fail(404,'หาสถานที่นี้ไม่เจอ');
    if (JSON.parse(trip.days_json).flat().includes(placeId)) return;
    const existing = db.prepare('SELECT 1 FROM trip_team_proposals WHERE trip_id = ? AND place_id = ?').get(tripId,placeId);
    if (existing) return;
    const {n} = db.prepare('SELECT COUNT(*) AS n FROM trip_team_proposals WHERE trip_id = ?').get(tripId);
    if (n >= 60) fail(409,'ห้องนี้มีข้อเสนอครบ 60 แห่งแล้ว');
    db.prepare('INSERT INTO trip_team_proposals(trip_id,place_id,proposed_at) VALUES(?,?,?)').run(tripId,placeId,Date.now());
  }

  function vote(tripId, userId, placeId, wanted) {
    const trip = roomFor(tripId,userId);
    const inPlan = JSON.parse(trip.days_json).flat().includes(placeId);
    const proposed = db.prepare('SELECT 1 FROM trip_team_proposals WHERE trip_id = ? AND place_id = ?').get(tripId,placeId);
    if ((!inPlan && !proposed) || !findPlaces([placeId]).has(placeId)) fail(404,'หาสถานที่ในห้องนี้ไม่เจอ');
    if (typeof wanted !== 'boolean') fail(400,'กรุณาเลือกคะแนนโหวตใหม่');
    if (wanted) db.prepare('INSERT OR IGNORE INTO trip_team_votes(trip_id,place_id,user_id) VALUES(?,?,?)').run(tripId,placeId,userId);
    else db.prepare('DELETE FROM trip_team_votes WHERE trip_id = ? AND place_id = ? AND user_id = ?').run(tripId,placeId,userId);
  }

  function accept(tripId, userId, placeId, dayIndex) {
    const trip = roomFor(tripId,userId,true);
    const proposed = db.prepare('SELECT 1 FROM trip_team_proposals WHERE trip_id = ? AND place_id = ?').get(tripId,placeId);
    if (!proposed) fail(404,'หาข้อเสนอในห้องนี้ไม่เจอ');
    addStop(trip,placeId,dayIndex);
  }

  function comparison(trip, currentBoard) {
    const raw = JSON.parse(trip.days_json);
    const ids = [...new Set([...raw.flat(),...currentBoard.options.map(option=>option.id)])];
    const places = findPlaces(ids);
    const {other,foodDailyPerPerson} = readBudget(trip);
    const plans = comparePlans({
      days:raw.map(group=>group.map(id=>places.get(id)||{id})),
      options:currentBoard.options.map(option=>({...places.get(option.id),...option})),
      travelMode:trip.travel_mode,startDate:trip.start_date,hoursPerDay:trip.hours_per_day,
      travelers:trip.travelers,vehicles:trip.vehicles,currency:trip.currency,budget:trip.budget,other,foodDailyPerPerson
    });
    return plans.filter((plan,index)=>index===0||plan.distanceKm<plans[0].distanceKm||
      (plan.distanceKm===plans[0].distanceKm&&plan.travelMinutes<plans[0].travelMinutes))
      .map(plan=>({...plan,version:hash(JSON.stringify([trip.updated_at,plan]))}));
  }

  function compare(tripId, userId) {
    const trip = roomFor(tripId,userId);
    return comparison(trip,board(tripId,userId)).map(({groups,breakdown,...preview})=>preview);
  }

  function applyPlan(tripId, userId, key, version) {
    const trip = roomFor(tripId,userId,true);
    const plan = comparison(trip,board(tripId,userId)).find(item=>item.key===key);
    if (!plan || plan.version!==version) fail(409,'คะแนนหรือแผนเปลี่ยนแล้ว กดเทียบแผนอีกครั้ง');
    saveGroups(trip,plan.groups,plan.breakdown||readBudget(trip));
  }

  return {list,board,createInvite,revokeInvite,join,removeMember,putProposal,vote,accept,compare,applyPlan};
}

module.exports = {createTripTeams};
