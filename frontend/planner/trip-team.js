'use strict';

const API = '/api/trip-teams';
const entry = document.getElementById('teamEntry');
const room = document.getElementById('teamRoom');
const status = document.getElementById('teamStatus');
const searchForm = document.getElementById('teamSearch');
const resultsBox = document.getElementById('teamResults');
const inviteValue = document.getElementById('inviteValue');
const inviteStorage = 'goaround-team-invite';
const tripId = new URLSearchParams(location.search).get('trip');
const invite = new URLSearchParams(location.hash.slice(1)).get('invite') ||
  (!tripId && sessionStorage.getItem(inviteStorage));
const roomPath = id => '/trip-team.html?' + new URLSearchParams({trip:id});
const roomApi = API + '/' + tripId;
const modes = {driving:'รถส่วนตัว',walking:'เดินเท้า',transit:'รถสาธารณะ'};

let board = null;
let actionPending = false;
let roomRequest = 0;
let searchRequest = 0;
let searchResults = null;

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, click, className = 'btn') {
  const node = element('button',text,className);
  node.type = 'button';
  node.addEventListener('click',click);
  return node;
}

function link(text, path, className = '') {
  const node = element('a',text,className);
  node.href = path;
  return node;
}

function money(amount, currency) {
  if (amount === null) return '—';
  return Number(amount).toLocaleString('th-TH',{maximumFractionDigits:2}) + (currency === 'THB' ? ' บาท' : ' ' + currency);
}

async function request(path, method = 'GET', body) {
  const options = {method,cache:'no-store'};
  if (body !== undefined) {
    options.headers = {'Content-Type':'application/json'};
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path,options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'เปิดห้องไม่สำเร็จ');
    error.status = response.status;
    throw error;
  }
  return data;
}

function showEntry(title, message) {
  room.hidden = true;
  entry.hidden = false;
  entry.replaceChildren(element('h1',title),element('p',message));
}

function signIn(next, inviteToken) {
  const href = '/login.html?' + new URLSearchParams({next});
  const control = link('เข้าสู่ระบบ',href,'btn primary');
  if (inviteToken) control.addEventListener('click',() => sessionStorage.setItem(inviteStorage,inviteToken));
  entry.append(control);
}

function placeTitle(place) {
  return place.th || place.en || 'จุดแวะ';
}

function placeLine(place) {
  const row = element('div','','team-place');
  row.append(link(placeTitle(place),'/#place=' + encodeURIComponent(place.id)));
  const price = place.priceFrom ?? null;
  const detail = [place.locTh || place.locEn,price === null ? '' : 'เริ่ม ' + money(price,place.currency)].filter(Boolean).join(' · ');
  if (detail) row.append(element('p',detail,'meta'));
  return row;
}

function voteButton(place) {
  const control = button('อยากไป · ' + place.votes,() =>
    changeRoom('/vote','PUT',{placeId:place.id,wanted:!place.voted}),'btn team-vote');
  control.setAttribute('aria-pressed',String(place.voted));
  control.setAttribute('aria-label','โหวตอยากไป ' + placeTitle(place) + ' ' + place.votes + ' เสียง');
  return control;
}

function renderDays(days) {
  const sections = days.map((places,index) => {
    const section = element('section','','card');
    section.append(element('h2','วันที่ ' + (index+1)));
    const list = element('ul','','team-list');
    if (!places.length) section.append(element('p','ยังไม่มีจุดแวะ','meta'));
    for (const place of places) {
      const item = element('li');
      item.append(placeLine(place),voteButton(place));
      list.append(item);
    }
    section.append(list);
    return section;
  });
  document.getElementById('teamDays').replaceChildren(...sections);
}

function renderOptions() {
  const items = board.options.map(place => {
    const card = element('article','','card');
    const actions = element('div','','actions');
    actions.append(voteButton(place));
    if (board.isOwner) {
      const day = element('select','','team-select');
      day.setAttribute('aria-label','เลือกวันที่จะเพิ่ม ' + placeTitle(place));
      board.trip.days.forEach((_,index) => day.add(new Option('วันที่ ' + (index+1),index)));
      actions.append(day,button('เพิ่มเข้าแผน',() =>
        changeRoom('/accept','POST',{placeId:place.id,dayIndex:Number(day.value)},'เพิ่มจุดแวะและอัปเดตงบแล้ว')));
    }
    card.append(placeLine(place),actions);
    return card;
  });
  document.getElementById('teamOptions').replaceChildren(...(items.length ? items : [element('p','ยังไม่มีข้อเสนอ ลองเลือกจุดแวะมาให้เพื่อนโหวต','meta')]));
}

function renderSearchResults() {
  if (!searchResults || !board) return;
  const listed = new Set([...board.trip.days.flat(),...board.options].map(place => place.id));
  const matches = searchResults.filter(place => !listed.has(place.id)).slice(0,8);
  resultsBox.replaceChildren(...matches.map(place => {
    const card = element('div','','card');
    card.append(placeLine(place),button('เสนอจุดแวะ',() => changeRoom('/proposal','POST',{placeId:place.id},'เพิ่มข้อเสนอให้เพื่อนโหวตแล้ว')));
    return card;
  }));
  if (!matches.length) resultsBox.append(element('p','ยังไม่มีจุดแวะใหม่ ลองค้นหาคำอื่น','meta'));
}

function renderMembers() {
  const list = document.getElementById('memberList');
  document.getElementById('memberSummary').textContent = 'สมาชิก ' + (board.members.length+1) + ' คน';
  list.replaceChildren(element('li',board.ownerName + ' · เจ้าของทริป'));
  for (const member of board.members) {
    const item = element('li');
    item.append(element('span',member.name + (member.id === board.userId ? ' · คุณ' : '')));
    if (board.isOwner) {
      const remove = button('นำออก',() => {
        if (!confirm('นำ ' + member.name + ' ออกจากห้องและปิดลิงก์ชวนเดิม?')) return;
        changeRoom('/members/' + member.id,'DELETE',undefined,'นำสมาชิกออกแล้ว');
      });
      remove.setAttribute('aria-label','นำ ' + member.name + ' ออกจากห้อง');
      item.append(remove);
    }
    list.append(item);
  }
  document.getElementById('teamInvite').hidden = !board.isOwner;
  document.getElementById('leaveTeam').hidden = board.isOwner;
  const expiry = board.inviteExpiresAt;
  document.getElementById('makeInvite').textContent = expiry ? 'สร้างลิงก์ใหม่' : 'สร้างลิงก์ชวนเพื่อน';
  document.getElementById('closeInvite').hidden = !expiry;
  document.getElementById('inviteExpiry').textContent = expiry ? 'ลิงก์ใช้ได้ถึง ' + new Date(expiry).toLocaleDateString('th-TH') : '';
  if (expiry !== inviteValue.dataset.expiry) {
    inviteValue.value = '';
    document.getElementById('inviteLink').hidden = true;
  }
}

function renderRoom(nextBoard) {
  board = nextBoard;
  entry.hidden = true;
  room.hidden = false;
  const trip = board.trip;
  document.title = trip.title + ' · GoAround';
  document.getElementById('teamTitle').textContent = trip.title;
  document.getElementById('teamOwner').textContent =
    [board.ownerName,trip.days.length + ' วัน',trip.startDate,modes[trip.travelMode]].filter(Boolean).join(' · ');
  const planner = document.getElementById('teamPlanner');
  planner.hidden = !board.isOwner;
  planner.href = '/planner.html?' + new URLSearchParams({trip:trip.id});
  const budget = trip.budgetSummary;
  document.getElementById('teamBudget').hidden = budget.target === null && budget.estimated === null;
  document.getElementById('teamTarget').textContent = money(budget.target,budget.currency);
  document.getElementById('teamEstimate').textContent = money(budget.estimated,budget.currency);
  document.getElementById('teamPerPerson').textContent = money(budget.perPerson,budget.currency);
  document.getElementById('nearTeam').hidden = !firstStop();
  renderDays(trip.days);
  renderOptions();
  renderMembers();
  renderSearchResults();
}

async function refreshRoom(silent = false) {
  if (actionPending) return;
  const run = ++roomRequest;
  try {
    const data = await request(roomApi);
    if (run === roomRequest) renderRoom(data.board);
  } catch (error) {
    if (run !== roomRequest) return;
    if (error.status === 401) {
      showEntry('เข้าสู่ห้องจัดทริป','เข้าสู่ระบบเพื่อเปิดห้องของคุณ');
      signIn(roomPath(tripId));
    } else if (error.status === 404 || error.status === 403) {
      showEntry('เปิดห้องไม่ได้',error.message);
      entry.append(link('ดูห้องของฉัน','/trip-team.html','btn'));
    } else if (!silent) {
      if (board) status.textContent = error.message;
      else showEntry('เปิดห้องไม่ได้',error.message);
    }
  }
}

async function changeRoom(path, method, body, message = '', onSuccess) {
  if (actionPending) return;
  actionPending = true;
  roomRequest++;
  status.textContent = 'กำลังอัปเดต…';
  try {
    const data = await request(roomApi+path,method,body);
    if (onSuccess?.(data) === false) return;
    renderRoom(data.board || (await request(roomApi)).board);
    status.textContent = message;
  } catch (error) {
    status.textContent = error.message;
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      actionPending = false;
      await refreshRoom();
    }
  } finally {
    actionPending = false;
  }
}

function firstStop() {
  return board.trip.days.flat().find(place => Number.isFinite(place.lat) && Number.isFinite(place.lon));
}

async function loadPlaces(path) {
  const run = ++searchRequest;
  searchResults = null;
  resultsBox.textContent = 'กำลังค้นหา…';
  try {
    const data = await request(path);
    if (run !== searchRequest) return;
    searchResults = data.places;
    renderSearchResults();
  } catch (error) {
    if (run === searchRequest) resultsBox.textContent = error.message;
  }
}

searchForm.addEventListener('submit',event => {
  event.preventDefault();
  const query = searchForm.elements.query.value.trim();
  if (query.length < 2) {
    resultsBox.textContent = 'พิมพ์ชื่อสถานที่อย่างน้อย 2 ตัวอักษร';
    return;
  }
  loadPlaces('/api/places?' + new URLSearchParams({q:query}));
});
document.getElementById('nearTeam').addEventListener('click',() => {
  const place = firstStop();
  const radiusKm = board.trip.travelMode === 'walking' ? 2 : 15;
  loadPlaces('/api/places/nearby?' + new URLSearchParams({lat:place.lat,lon:place.lon,radiusKm,includeOsm:1}));
});
document.getElementById('refreshTeam').addEventListener('click',() => refreshRoom());
document.getElementById('compareTeam').addEventListener('click',async event => {
  const control = event.currentTarget;
  const panel = document.getElementById('teamComparison');
  control.disabled = true;
  panel.textContent = 'กำลังหาทางจัดจุดแวะ…';
  try {
    const {plans} = await request(roomApi+'/compare');
    if (!plans.length) {
      panel.textContent = 'โหวตข้อเสนอที่ยังไม่ได้อยู่ในแผน หรือเช็กว่ามีวันและเวลาว่างให้เพิ่มจุดแวะ';
      return;
    }
    panel.replaceChildren(...plans.map(plan => {
      const section = element('article','','card');
      const journey = plan.distanceKm.toLocaleString('th-TH') + ' กม. · ' + plan.travelMinutes + ' นาที';
      const budget = plan.budgetSummary;
      section.append(element('h3',plan.key==='votes'?'ตามใจกลุ่ม':'เดินทางน้อยกว่า'),
        element('p','เดินทางระหว่างจุดแวะประมาณ ' + journey,'meta'));
      if (budget.perPerson!==null) section.append(element('p','เฉลี่ย ' + money(budget.perPerson,budget.currency) + '/คน'));
      if (budget.remaining!==null) section.append(element('p',budget.remaining===0 ? 'พอดีงบ' :
        (budget.remaining>0?'เหลืองบ ':'เกินงบ ')+money(Math.abs(budget.remaining),budget.currency),'meta'));
      const list = element('ul','','team-list');
      for (const place of plan.added) list.append(element('li',place.name + ' · วันที่ ' + place.day + ' · ' + place.votes + ' โหวต'));
      section.append(list);
      if (board.isOwner) section.append(button('ใช้ตัวเลือกนี้',() =>
        changeRoom('/apply-plan','POST',{key:plan.key,version:plan.version},'อัปเดตแผนและงบของกลุ่มแล้ว',() => {
          panel.replaceChildren();
        }),'btn primary'));
      return section;
    }));
  } catch (error) {
    panel.textContent = error.message;
  } finally {
    control.disabled = false;
  }
});
document.getElementById('makeInvite').addEventListener('click',() =>
  changeRoom('/invite','POST',undefined,'คัดลอกลิงก์เพื่อส่งให้เพื่อนได้เลย',data => {
    inviteValue.value = new URL(data.url,location.origin).href;
    inviteValue.dataset.expiry = data.expiresAt;
    document.getElementById('inviteLink').hidden = false;
  }));
document.getElementById('closeInvite').addEventListener('click',() =>
  changeRoom('/invite','DELETE',undefined,'ปิดลิงก์เดิมแล้ว สมาชิกเดิมยังอยู่ในห้อง'));
document.getElementById('copyInvite').addEventListener('click',async () => {
  try {
    await navigator.clipboard.writeText(inviteValue.value);
    status.textContent = 'คัดลอกลิงก์แล้ว';
  } catch {
    inviteValue.focus();
    inviteValue.select();
    status.textContent = 'เลือกลิงก์แล้ว กดคัดลอกได้เลย';
  }
});
document.getElementById('leaveTeam').addEventListener('click',() => {
  if (!confirm('ออกจากห้องจัดทริปนี้?')) return;
  changeRoom('/members/' + board.userId,'DELETE',undefined,'',() => {
    location.assign('/trip-team.html');
    return false;
  });
});

async function showInvitation(token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    sessionStorage.removeItem(inviteStorage);
    showEntry('เปิดคำชวนไม่ได้','ลิงก์ชวนไม่ถูกต้อง');
    return;
  }
  const me = await request('/api/auth/me');
  showEntry('มาช่วยกันจัดทริป','เข้าร่วมห้องเพื่อเสนอจุดแวะและโหวตกับเพื่อน');
  if (!me.user) {
    signIn('/trip-team.html',token);
    return;
  }
  const join = button('เข้าร่วมห้อง',async () => {
    join.disabled = true;
    try {
      const data = await request(API+'/join','POST',{token});
      sessionStorage.removeItem(inviteStorage);
      location.replace(roomPath(data.tripId));
    } catch (error) {
      if (error.status === 400 || error.status === 404) sessionStorage.removeItem(inviteStorage);
      entry.querySelector('p').textContent = error.message;
      join.disabled = false;
    }
  },'btn primary');
  entry.append(join);
}

async function showRooms() {
  try {
    const {trips} = await request(API);
    showEntry('ห้องจัดทริป',trips.length ? 'เปิดห้องของคุณหรือทริปที่เข้าร่วมไว้' : 'บันทึกทริปแรกเพื่อเปิดห้องชวนเพื่อน');
    const cards = element('div','','cards');
    for (const trip of trips) {
      const card = element('article','','card');
      const heading = element('h2');
      heading.append(link(trip.title,roomPath(trip.id)));
      card.append(heading,element('p',trip.days + ' วัน · ' + (trip.isOwner ? 'ทริปของคุณ' : trip.ownerName),'meta'));
      cards.append(card);
    }
    entry.append(trips.length ? cards : link('ไปวางทริป','/planner.html','btn primary'));
  } catch (error) {
    showEntry('ห้องจัดทริป',error.status === 401 ? 'เข้าสู่ระบบเพื่อดูห้องจัดทริปของคุณ' : error.message);
    if (error.status === 401) signIn('/trip-team.html');
  }
}

if (invite) showInvitation(invite).catch(error => showEntry('เปิดคำชวนไม่ได้',error.message));
else if (tripId && /^[a-f0-9-]{36}$/.test(tripId)) {
  refreshRoom();
  setInterval(() => {
    if (board && !room.hidden && !document.hidden && !room.contains(document.activeElement)) refreshRoom(true);
  },12000);
} else showRooms();
