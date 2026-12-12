'use strict';

const root = document.getElementById('guide');
const query = new URLSearchParams(location.search);
const guideId = location.pathname.split('/')[2];
const myTrips = !guideId && query.get('view') === 'mine';
document.getElementById(myTrips ? 'my-trips-tab' : 'library-tab').setAttribute('aria-current','page');
if (myTrips) document.title = 'ทริปของฉัน · GoAround';
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());
const schedule = window.GoAroundSchedule;
const modeLabels = {walking: 'เดินเท้า', driving: 'รถส่วนตัว'};
const money = new Intl.NumberFormat('th-TH');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

async function get(path) {
  const response = await fetch(path, {cache: 'no-store', headers: {Accept: 'application/json'}});
  if (!response.ok) {
    const error = new Error(response.status === 404 ? 'ทริปนี้ยังไม่ได้เผยแพร่' : 'โหลดทริปไม่สำเร็จ');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function plannerUrl(guide, places, date) {
  const params = new URLSearchParams({
    guide: guide.id, places: places.join(','), date, mode: guide.mode, province: guide.province || 'TH-50'
  });
  return '/planner.html?' + params;
}

function guideCard(g) {
  const date = nextDate(g, today, true);
  const details = '/trips/' + encodeURIComponent(g.id) + '?date=' + encodeURIComponent(date);
  const stops = g.stopNames.map(name => '<li>' + esc(name) + '</li>').join('');
  return '<article class="card library-card"><div class="guide-facts">' +
    '<span>' + esc(g.destinationTh) + '</span><span>' + esc(g.durationDays) + ' วัน · ' +
    esc(modeLabels[g.mode]) + '</span></div><h2><a href="' + esc(details) + '">' + esc(g.th) +
    '</a></h2><p>' + esc(g.description) + '</p><ul class="guide-stops" aria-label="จุดแวะ">' + stops +
    '</ul><p class="meta">' + esc(g.dayLabel) + '</p><p class="guide-price">' +
    '<strong>฿' + esc(money.format(g.budgetPerPerson)) + '</strong> <span>โดยประมาณ / คน</span></p>' +
    '<div class="library-actions"><a class="btn primary" href="' + esc(plannerUrl(g, g.stops, date)) +
    '" aria-label="ใช้แผนนี้ ' + esc(g.th) + '">ใช้แผนนี้</a><a class="btn" href="' + esc(details) +
    '" aria-label="ดูเส้นทาง ' + esc(g.th) + '">ดูเส้นทาง</a></div></article>';
}

function renderList(guides) {
  root.innerHTML = '<section class="library-intro' + (guides.length ? ' library-intro-photo' : '') + '">' +
    '<div><h1>คลังทริป</h1><p>เลือกแผนที่ตรงกับงบ แล้วปรับให้เป็นทริปของคุณ</p></div></section>';
  if (!guides.length) {
    root.insertAdjacentHTML('beforeend','<div class="info library-empty"><p>ยังไม่มีแผนแนะนำ</p>' +
      '<a class="btn primary" href="/planner.html">สร้างทริป</a></div>');
    return;
  }
  const dayOptions = [...new Set(guides.map(guide => guide.durationDays))].sort((a,b) => a-b)
    .map(days => '<option value="' + esc(days) + '">' + esc(days) + ' วัน</option>').join('');
  root.insertAdjacentHTML('beforeend',
    '<form class="library-filters" id="guide-filters" aria-label="กรองทริป">' +
    '<label>จำนวนวัน<select name="days"><option value="">ทุกระยะเวลา</option>' + dayOptions + '</select></label>' +
    '<label>งบต่อคน (บาท)<input name="budget" type="number" min="0" step="1" inputmode="numeric" placeholder="ไม่จำกัด"></label>' +
    '<label>วิธีเดินทาง<select name="mode"><option value="">ทุกวิธี</option>' +
    Object.entries(modeLabels).map(([value,label]) => '<option value="' + esc(value) + '">' + esc(label) + '</option>').join('') +
    '</select></label><button class="btn" type="reset">ล้างตัวกรอง</button></form>' +
    '<p id="guide-results" class="library-results" role="status"></p>' +
    '<div id="guide-cards" class="cards library-cards"></div>' +
    '<p class="meta library-cost-note">งบอ้างอิงสำหรับ 1 คน รวมอาหารและค่าเข้าชมโดยประมาณ ' +
    'ทริปใช้รถคิดค่าน้ำมันระหว่างจุดแวะ</p>');
  const form = document.getElementById('guide-filters');
  const days = form.elements.days;
  const budget = form.elements.budget;
  const mode = form.elements.mode;
  days.value = [...days.options].some(option => option.value === query.get('days')) ? query.get('days') : '';
  budget.value = /^\d+$/.test(query.get('budget') || '') ? query.get('budget') : '';
  mode.value = Object.hasOwn(modeLabels,query.get('mode')) ? query.get('mode') : '';
  const results = document.getElementById('guide-results');
  const cards = document.getElementById('guide-cards');
  const update = () => {
    const budgetLimit = budget.value !== '' && budget.validity.valid ? budget.valueAsNumber : Infinity;
    const filtered = guides.filter(guide => (!days.value || guide.durationDays === Number(days.value)) &&
      (!mode.value || guide.mode === mode.value) && guide.budgetPerPerson <= budgetLimit);
    results.textContent = 'พบ ' + filtered.length + ' ทริป';
    cards.innerHTML = filtered.map(guideCard).join('') ||
      '<p class="info library-empty">ไม่พบทริปตามตัวกรอง ลองเพิ่มงบหรือเลือกวิธีเดินทางแบบอื่น</p>';
    const filters = new URLSearchParams();
    if (days.value) filters.set('days',days.value);
    if (Number.isFinite(budgetLimit)) filters.set('budget',budgetLimit);
    if (mode.value) filters.set('mode',mode.value);
    history.replaceState(null,'',filters.size ? '/trips?' + filters : '/trips');
  };
  form.addEventListener('input',update);
  form.addEventListener('reset',() => requestAnimationFrame(update));
  form.addEventListener('submit',event => event.preventDefault());
  update();
}

function nextDate(g, start, includeStart = false) {
  for (let i = includeStart ? 0 : 1; i < 8; i++) {
    const day = schedule.addDays(start, i);
    if (g.days.includes(schedule.weekday(day))) return day;
  }
  return '';
}

function myTripCard(trip) {
  const params = new URLSearchParams({trip:trip.id});
  const title = trip.title || 'ทริปของฉัน';
  const date = trip.startDate ? ' · ' + esc(trip.startDate) : '';
  return '<article class="card library-card"><h3>' + esc(title) + '</h3><p class="meta">' +
    esc(trip.days) + ' วัน' + date + (trip.isOwner ? '' : ' · เจ้าของทริป ' + esc(trip.ownerName)) +
    '</p><div class="library-actions">' + (trip.isOwner ? '<a class="btn primary" href="/planner.html?' +
    esc(params) + '" aria-label="แก้แผน ' + esc(title) + '">แก้แผน</a>' : '') +
    '<a class="btn' + (trip.isOwner ? '' : ' primary') + '" href="/trip-team.html?' + esc(params) +
    '" aria-label="เปิดห้องทริป ' + esc(title) + '">เปิดห้องทริป</a></div></article>';
}

async function renderMyTrips() {
  root.innerHTML = '<div class="hero"><h1>ทริปของฉัน</h1><p>กลับมาแก้แผนที่บันทึกไว้หรือเข้าห้องทริปของเพื่อน</p></div>' +
    '<div id="my-trip-list"><p role="status">กำลังโหลดทริป…</p></div>';
  const list = document.getElementById('my-trip-list');
  try {
    const {trips} = await get('/api/trip-teams');
    const sections = [
      ['ทริปที่บันทึกไว้', trips.filter(trip => trip.isOwner),
        'ยังไม่มีทริปที่บันทึกไว้ <a href="/trips">เลือกแผนจากคลังทริป</a>'],
      ['ทริปที่เพื่อนชวน', trips.filter(trip => !trip.isOwner),
        'ห้องทริปจะแสดงที่นี่เมื่อคุณเปิดลิงก์ชวนและเข้าร่วมแล้ว']
    ];
    list.innerHTML = sections.map(([title,items,empty]) =>
      '<section class="my-trip-section"><h2>' + title + '</h2>' + (items.length ?
        '<div class="cards library-cards">' + items.map(myTripCard).join('') + '</div>' :
        '<p class="info">' + empty + '</p>') + '</section>').join('');
  } catch (error) {
    if (error.status !== 401) throw error;
    const params = new URLSearchParams({next:'/trips?view=mine'});
    list.innerHTML = '<div class="info library-empty"><p>เข้าสู่ระบบเพื่อดูทริปที่บันทึกไว้และทริปที่เพื่อนชวน</p>' +
      '<a class="btn primary" href="/login.html?' + esc(params) + '">เข้าสู่ระบบ</a></div>';
  }
}

function stopHtml(place, slot, g, index) {
  const warnings = {closed: 'ปิดในวันที่เลือก', outside_hours: 'ไปไม่ทันช่วงเปิด', day_full: 'เกินเวลาทริป', unconfirmed: 'ควรยืนยันเวลาเปิดก่อนเดินทาง'};
  const status = warnings[slot.status];
  const placeUrl = window.TravalLinks.placeUrl(place);
  const hours = schedule.windowsFor(place.openingHours, schedule.weekday(g.date));
  const openText = hours?.length ? 'เวลาเปิด ' + hours.map(([from,to]) => schedule.clock(from) + '–' + schedule.clock(to)).join(', ') : '';
  const costText = place.admissionNote || (place.priceFrom === null ? 'ค่าเข้าชมยังไม่ยืนยัน' :
    'ค่าเข้าชมเริ่ม ' + Number(place.priceFrom).toLocaleString('th-TH') + ' บาท');
  const source = /^https:\/\//.test(place.source || '') ?
    '<a href="' + esc(place.source) + '" target="_blank" rel="noopener noreferrer">ข้อมูลสถานที่</a>' : '';
  return '<li class="stop"><div class="time">' + (slot.arrival === null || !g.available ? '—' : schedule.clock(slot.arrival)) +
    '<small>แวะ ' + esc(slot.duration) + ' นาที</small></div><div><h2>' + esc(place.th) +
    '</h2><small lang="en">' + esc(place.en) + '</small><p>' + esc(place.storyTh) + '</p>' +
    (openText ? '<p class="meta">' + esc(openText) + '</p>' : '') +
    '<p class="meta">' + esc(costText) + '</p>' +
    (status ? '<p class="meta">' + esc(status) + '</p>' : '') +
    (index === 0 ? '' : '<p class="meta">เผื่อเดินทางจากจุดก่อนหน้า ' + esc(g.legMinutes[index - 1]) + ' นาที</p>') +
    '<p class="actions"><a href="' + esc(placeUrl) + '" target="_blank" rel="noopener noreferrer">เปิดจุดบนแผนที่</a>' + source + '</p></div></li>';
}

function renderGuide(g) {
  document.title = g.th + ' · GoAround';
  const map = window.TravalLinks.directionsUrl(g.stops, g.mode);
  const recommendedDate = nextDate(g, g.date);
  const applyUrl = plannerUrl(g, g.stops.map(place => place.id), g.available ? g.date : recommendedDate);
  const applyLabel = g.available ? 'ใช้แผนนี้กับทริปของฉัน' : 'ใช้แผนในวันถัดไปที่แนะนำ';
  const actions = '<a class="btn primary" href="' + esc(applyUrl) + '">' + applyLabel + '</a>' +
    '<button type="button" class="btn" id="share-guide">แชร์ลิงก์</button>';
  root.innerHTML = '<div class="hero"><h1>' + esc(g.th) + '</h1><p lang="en">' +
    esc(g.en) + '</p><p>' + esc(g.description) + '</p><p class="meta">' + esc(g.dayLabel) + ' · ' + esc(modeLabels[g.mode]) +
    '</p></div><form class="controls"><label for="travel-date">วันเดินทาง <input id="travel-date" name="date" type="date" value="' +
    esc(g.date) + '" required></label><button class="btn primary" type="submit">ดูแผนวันนี้</button>' + actions +
    '</form>' + (!g.available ? '<p class="info warning">ทริปนี้เหมาะกับ ' + esc(g.dayLabel) +
      ' <a href="?date=' + encodeURIComponent(recommendedDate) + '">ดูวันถัดไปที่แนะนำ</a></p>' : '') +
    '<p class="meta">เวลาเดินทางเป็นเวลาที่เผื่อไว้ ตรวจวันหยุดพิเศษกับสถานที่ก่อนออกเดินทาง · ตรวจข้อมูลออนไลน์ล่าสุด ' +
    esc(g.checkedOn) + '</p><p id="share-status" role="status"></p>' +
    '<ol class="stops">' + g.stops.map((place, i) => stopHtml(place, g.schedule[i], g, i)).join('') +
    '</ol>' + (g.available && map && g.schedule.every(stop => stop.arrival !== null) ?
      '<a class="btn primary" href="' + esc(map) + '" target="_blank" rel="noopener noreferrer">เปิดเส้นทางทั้งหมด</a>' : '');
  document.getElementById('share-guide').addEventListener('click', async () => {
    const url = new URL(location.href);
    url.searchParams.set('date', g.date);
    try {
      if (navigator.share) await navigator.share({title: g.th, url: url.href});
      else {
        await navigator.clipboard.writeText(url.href);
        document.getElementById('share-status').textContent = 'คัดลอกลิงก์แล้ว';
      }
    } catch (error) {
      if (error.name !== 'AbortError') document.getElementById('share-status').textContent = url.href;
    }
  });
}

const path = guideId ? '/api/guides/' + encodeURIComponent(guideId) + '?date=' +
  encodeURIComponent(schedule.dateISO(query.get('date')) || today) : '/api/guides';
(myTrips ? renderMyTrips() : get(path).then(data => guideId ? renderGuide(data.guide) : renderList(data.guides)))
  .catch(error => {
    root.textContent = error.message + ' ';
    const fallback = document.createElement('a');
    fallback.href = myTrips ? '/trips?view=mine' : '/trips';
    fallback.textContent = guideId ? 'กลับคลังทริป' : 'ลองอีกครั้ง';
    root.append(fallback);
  })
  .finally(() => root.setAttribute('aria-busy', 'false'));
