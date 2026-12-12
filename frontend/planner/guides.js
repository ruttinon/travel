'use strict';

const root = document.getElementById('guide');
const guideId = location.pathname.split('/')[2];
const initialDate = new URLSearchParams(location.search).get('date');
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());
const schedule = window.GoAroundSchedule;
const modeLabels = {walking: 'เดิน', driving: 'ใช้รถและเดินช่วงสั้น ๆ'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

async function get(path) {
  const response = await fetch(path, {headers: {Accept: 'application/json'}});
  if (!response.ok) throw new Error(response.status === 404 ? 'ทริปนี้ยังไม่ได้เผยแพร่' : 'โหลดทริปไม่สำเร็จ');
  return response.json();
}

function renderList(guides) {
  root.innerHTML = '<div class="hero"><h1>ทริป 1 วัน เชียงใหม่</h1><p>เลือกเส้นทางและวันเดินทาง แล้วเปิดแผนที่ไปยังจุดแวะแต่ละแห่งได้เลย</p></div>' +
    (guides.length ? '<div class="cards">' + guides.map(g => (
      '<article class="card"><p class="meta">' + esc(g.dayLabel) + ' · ' + esc(modeLabels[g.mode]) +
      '</p><h2><a href="/trips/' + encodeURIComponent(g.id) + '">' + esc(g.th) +
      '</a></h2><p>' + esc(g.description) + '</p></article>'
    )).join('') + '</div>' : '<p class="info">กำลังเตรียมเส้นทางแรกของเชียงใหม่</p>');
}

function nextDate(g, start) {
  for (let i = 1; i < 8; i++) {
    const day = schedule.addDays(start, i);
    if (g.days.includes(schedule.weekday(day))) return day;
  }
  return '';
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
  const params = new URLSearchParams({guide:g.id,places: g.stops.map(p => p.id).join(','), date: g.date, mode: g.mode, province: 'TH-50'});
  const actions = '<a class="btn primary" href="/planner.html?' + esc(params) + '">ใช้แผนนี้กับทริปของฉัน</a>' +
    '<button type="button" class="btn" id="share-guide">แชร์ลิงก์</button>';
  root.innerHTML = '<div class="hero"><a href="/trips">← ทริปเชียงใหม่</a><h1>' + esc(g.th) + '</h1><p lang="en">' +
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
  encodeURIComponent(schedule.dateISO(initialDate) || today) : '/api/guides';
get(path).then(data => guideId ? renderGuide(data.guide) : renderList(data.guides))
  .catch(error => {
    root.textContent = error.message + ' ';
    const fallback = document.createElement('a');
    fallback.href = '/planner.html?province=TH-50';
    fallback.textContent = 'ไปหน้าจัดทริปเชียงใหม่';
    root.append(fallback);
  })
  .finally(() => root.setAttribute('aria-busy', 'false'));
