'use strict';

const root = document.getElementById('sharedTrip');
const token = location.hash.slice(1);

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderTrip(trip) {
  document.title = trip.title + ' · GoAround';
  root.replaceChildren(element('h1', trip.title));
  const mode = {driving:'รถยนต์',walking:'เดินเท้า',transit:'รถสาธารณะ',taxi:'แท็กซี่'}[trip.travelMode];
  const summary = [trip.days.length + ' วัน', trip.startDate, mode].filter(Boolean).join(' · ');
  root.append(element('p', summary));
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
