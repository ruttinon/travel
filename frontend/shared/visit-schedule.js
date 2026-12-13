(function (root, factory) {
  const helpers = factory();
  if (typeof module === 'object' && module.exports) module.exports = helpers;
  else root.GoAroundSchedule = helpers;
})(globalThis, function () {
  'use strict';

  const days = [
    ['sun', 'sunday', 'อา', 'อาทิตย์', 'วันอาทิตย์'],
    ['mon', 'monday', 'จ', 'จันทร์', 'วันจันทร์'],
    ['tue', 'tues', 'tuesday', 'อ', 'อังคาร', 'วันอังคาร'],
    ['wed', 'wednesday', 'พ', 'พุธ', 'วันพุธ'],
    ['thu', 'thur', 'thursday', 'พฤ', 'พฤหัส', 'พฤหัสบดี', 'วันพฤหัสบดี'],
    ['fri', 'friday', 'ศ', 'ศุกร์', 'วันศุกร์'],
    ['sat', 'saturday', 'ส', 'เสาร์', 'วันเสาร์']
  ];
  function minutes(time) {
    if (!/^\d{1,2}[:.]\d{2}$/.test(time || '')) return null;
    const [h, m] = time.split(/[:.]/).map(Number);
    return m < 60 && (h < 24 || (h === 24 && m === 0)) ? h * 60 + m : null;
  }
  function clock(value) {
    return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
  }
  function dateISO(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const d = new Date(date + 'T12:00:00Z');
    return Number.isFinite(+d) && d.toISOString().slice(0, 10) === date ? date : '';
  }
  function addDays(date, offset) {
    if (!dateISO(date)) return '';
    const d = new Date(date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  }
  function weekday(date) {
    return dateISO(date) ? new Date(date + 'T12:00:00Z').getUTCDay() : null;
  }
  function dayNumbers(value) {
    const s = String(value || '').toLowerCase().replace(/\./g, '').trim();
    if (['ทุกวัน', 'daily', 'every day'].includes(s)) return [0, 1, 2, 3, 4, 5, 6];
    if (['วันธรรมดา', 'weekdays'].includes(s)) return [1, 2, 3, 4, 5];
    if (['weekend', 'weekends'].includes(s)) return [6, 0];
    return s.split(/[,/]/).flatMap(part => {
      const ends = part.split(/\s*(?:[-–—]|ถึง|\bto\b)\s*/).map(v => days.findIndex(names => names.includes(v.trim())));
      if (ends.some(n => n < 0) || ends.length > 2) return [-1];
      if (ends.length === 1) return ends;
      const [first, last] = ends;
      return Array.from({length: (last - first + 7) % 7 + 1}, (_, i) => (first + i) % 7);
    });
  }
  function hoursFromLines(lines) {
    const output = {};
    for (const item of lines || []) {
      const numbered = dayNumbers(item.days);
      if (numbered.some(n => n < 0)) return null;
      const value = String(item.time || '').trim();
      const closed = /^(?:ปิด(?:ทำการ)?|closed)$/i.test(value);
      const pairs = closed ? [] : value.split(/[,/]/).map(part => part.trim().split(/\s*(?:[-–—]|ถึง|\bto\b)\s*/));
      if (!closed && pairs.some(p => p.length !== 2 || minutes(p[0]) === null || minutes(p[1]) === null || minutes(p[0]) >= minutes(p[1]))) return null;
      for (const n of numbered) {
        if (closed || !output[n]) output[n] = [];
        output[n].push(...pairs.map(([start, end]) => [clock(minutes(start)), clock(minutes(end))]));
      }
    }
    return Object.keys(output).length ? output : null;
  }
  function windowsFor(hours, day) {
    if (!hours || typeof hours !== 'object' || day === null) return null;
    if (!Object.keys(hours).length || Object.keys(hours).some(k => !/^[0-6]$/.test(k))) return null;
    const slots = hours[day];
    if (!Array.isArray(slots)) return null;
    return slots.filter(Array.isArray).map(([from, to]) => [minutes(from), minutes(to)])
      .filter(([from, to]) => from !== null && to !== null && from < to).sort((a, b) => a[0] - b[0]);
  }
  function visitDuration(place) {
    const explicit = Number(place.visitMinutes);
    if (explicit > 0) return Math.max(10, Math.min(240, Math.round(explicit)));
    const parsed = /^\s*(\d+(?:[.,]\d+)?)\s*(minutes?|mins?|นาที|hours?|hrs?|h|ชั่วโมง|ชม\.?)\s*$/i.exec(String(place.visit || ''));
    if (!parsed) return 60;
    const unit = /^(?:m|น)/i.test(parsed[2]) ? 1 : 60;
    return Math.max(10, Math.min(240, Math.round(Number(parsed[1].replace(',', '.')) * unit)));
  }
  function scheduleStops(places, legs, options = {}) {
    const day = weekday(options.date);
    let time = minutes(options.start || '09:00') ?? 540;
    let prevIndex = -1;
    return places.map((place, i) => {
      const drive = prevIndex < 0 ? 0 : legs.slice(prevIndex, i).reduce((sum, leg) => sum + (Number(leg.travelMinutes) || 0), 0);
      const earliest = Math.ceil(time + drive);
      const duration = visitDuration(place);
      const windows = windowsFor(place.openingHours, day);
      const slot = windows?.find(([from, to]) => Math.max(from, earliest) + duration <= to);
      if (windows && !slot) return {arrival: null, duration, status: windows.length ? 'outside_hours' : 'closed'};
      const arrival = slot ? Math.max(slot[0], earliest) : earliest;
      if (arrival + duration > (options.latest ?? 1440)) return {arrival: null, duration, status: 'day_full'};
      time = arrival + duration + (options.breakAfter?.[i] || 0);
      prevIndex = i;
      return {arrival, duration, status: windows ? 'scheduled' : 'unconfirmed'};
    });
  }
  return {minutes, clock, dateISO, addDays, weekday, hoursFromLines, windowsFor, visitDuration, scheduleStops};
});
