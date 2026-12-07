'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {contactLinks} = require('../frontend/shared/place-links');

test('contact links display published phone, LINE and websites while skipping unsupported values', () => {
  assert.deepEqual(contactLinks({
    phone:'02 123 4567; 02 555 4321',line:'@old-town',website:'https://shop.example/contact'
  }), [
    {type:'phone',href:'tel:021234567'},
    {type:'line',href:'https://line.me/R/ti/p/%40old-town'},
    {type:'website',href:'https://shop.example/contact'}
  ]);
  assert.deepEqual(contactLinks({}),[]);
  assert.deepEqual(contactLinks({
    phone:'unavailable',line:'https://example.test/line',website:'file:///sample.txt'
  }),[]);
});
