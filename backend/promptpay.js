'use strict';

function mobileNumber(value) {
  const digits = String(value ?? '').replace(/[\s-]/g, '');
  const local = digits.startsWith('+66') ? '0' + digits.slice(3) : digits;
  return /^0\d{9}$/.test(local) ? local : '';
}

function thbAmount(satang) {
  return Math.floor(satang / 100) + '.' + String(satang % 100).padStart(2, '0');
}

function tag(id, value) {
  return id + String(value.length).padStart(2, '0') + value;
}

function checksum(value) {
  let crc = 0xffff;
  for (const byte of Buffer.from(value, 'ascii')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function promptPayPayload(phone, satang) {
  const mobile = mobileNumber(phone);
  if (!mobile || !Number.isSafeInteger(satang) || satang < 1 || satang > 100000000) {
    throw new RangeError('Invalid PromptPay destination or amount');
  }
  const account = tag('00', 'A000000677010111') + tag('01', '0066' + mobile.slice(1));
  const body = tag('00', '01') + tag('01', '12') + tag('29', account) +
    tag('53', '764') + tag('54', thbAmount(satang)) + tag('58', 'TH') + '6304';
  return body + checksum(body);
}

function promptPayImage(phone, satang) {
  const qrcode = require('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(promptPayPayload(phone, satang), 'Byte');
  qr.make();
  return qr.createDataURL(6, 24);
}

module.exports = {mobileNumber,thbAmount,promptPayPayload,promptPayImage};
