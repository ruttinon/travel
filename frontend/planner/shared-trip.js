'use strict';

const root = document.getElementById('sharedTrip');
const token = location.hash.slice(1);

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderDayNavigation(section, places, mode) {
  const points = places.filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lon) || place.googlePlaceId);
  if (!points.length) return;
  const actions = element('div','','actions');
  // Keep link segments short enough for Google Maps in mobile browsers.
  const stopsPerLink = 5;
  for (let start=0; start===0 || start<points.length-1; start+=stopsPerLink-1) {
    const url = TravalLinks.directionsUrl(points.slice(start,start+stopsPerLink),mode);
    if (!url) continue;
    const link = element('a',points.length<=stopsPerLink ? 'เปิดเส้นทางวันนี้ ↗' :
      'เปิดเส้นทางช่วงที่ ' + (start/(stopsPerLink-1)+1) + ' ↗','btn');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
  }
  section.append(actions);
}

function renderTrip(trip) {
  document.title = trip.title + ' · GoAround';
  root.replaceChildren(element('h1', trip.title));
  const mode = {driving:'รถยนต์',walking:'เดินเท้า',transit:'รถสาธารณะ',taxi:'แท็กซี่'}[trip.travelMode];
  const summary = [trip.days.length + ' วัน', trip.startDate, mode].filter(Boolean).join(' · ');
  root.append(element('p', summary));
  const actions = element('div','','actions');
  if (trip.days.some(places=>places.length)) {
    const copy = element('a','ใช้แผนนี้กับทริปของฉัน','btn primary');
    copy.href = '/planner.html#shared=' + token;
    actions.append(copy);
  }
  const share = element('button',navigator.share?'ส่งต่อทริป':'คัดลอกลิงก์','btn');
  share.type = 'button';
  const shareStatus = element('span','','meta');
  shareStatus.setAttribute('role','status');
  share.addEventListener('click',async()=>{
    try {
      if (navigator.share) await navigator.share({title:trip.title,url:location.href});
      else {
        await navigator.clipboard.writeText(location.href);
        shareStatus.textContent='คัดลอกลิงก์แล้ว';
      }
    } catch(error) {
      if (error.name!=='AbortError') shareStatus.textContent='คัดลอกลิงก์จากแถบที่อยู่เพื่อส่งต่อ';
    }
  });
  actions.append(share,shareStatus);
  root.append(actions);
  if (trip.budgetSummary) {
    const {target, estimated, remaining, currency, perPerson, travelers} = trip.budgetSummary;
    const format = amount => amount.toLocaleString('th-TH', {maximumFractionDigits:2}) + ' ' + (currency === 'THB' ? 'บาท' : currency);
    const section = element('section', '', 'card');
    section.append(element('h2', 'งบทั้งทริป'));
    if (target !== null) section.append(element('p', 'งบที่ตั้งไว้ ' + format(target)));
    if (estimated !== null) section.append(element('p', 'ค่าใช้จ่ายโดยประมาณ ' + format(estimated)));
    if (perPerson != null) section.append(element('p', 'เฉลี่ย ' + format(perPerson) + '/คน · ' + travelers + ' คน'));
    if (remaining !== null) {
      const status = remaining === 0 ? 'พอดีงบ' : (remaining > 0 ? 'เหลืองบ ' : 'เกินงบ ') + format(Math.abs(remaining));
      section.append(element('strong', status));
    }
    root.append(section);
  }
  trip.days.forEach((places, index) => {
    const section = element('section', '', 'card');
    section.append(element('h2', 'วันที่ ' + (index + 1)));
    if (!places.length) {
      section.append(element('p', 'ไม่มีจุดแวะที่แสดงในวันนี้'));
    } else {
      const list = document.createElement('ol');
      for (const place of places) {
        const item = document.createElement('li');
        const link = element('a', place.th || place.en || 'รายละเอียดสถานที่');
        link.href = '/#place=' + encodeURIComponent(place.id);
        item.append(link);
        const area = place.locTh || place.locEn;
        if (area) item.append(document.createTextNode(' · ' + area));
        list.append(item);
      }
      section.append(list);
      renderDayNavigation(section,places,trip.travelMode);
    }
    root.append(section);
  });
}

async function loadTrip() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('ลิงก์ทริปไม่ถูกต้อง');
  const response = await fetch('/api/trips/shared/' + token, {cache:'no-store',credentials:'omit'});
  if (response.status === 404) throw new Error('ลิงก์นี้หมดอายุหรือถูกปิดแล้ว');
  if (!response.ok) throw new Error('เปิดทริปไม่สำเร็จ กรุณาลองใหม่');
  renderTrip((await response.json()).trip);
}

loadTrip().catch(error => {
  root.replaceChildren(element('h1','เปิดทริปไม่ได้'),element('p',error.message));
});
