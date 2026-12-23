'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { formatTime } = require('../src/format-time');

test('shows a UTC time in Malaysia time, 8 hours later', () => {
  assert.strictEqual(formatTime(new Date('2026-12-21T03:25:12Z')), '21 Dec 2026, 11:25 am');
  assert.strictEqual(formatTime(new Date('2026-12-21T17:05:00Z')), '22 Dec 2026, 1:05 am');
});

test('shows midnight and noon as 12, not 0, on every Node version', () => {
  assert.strictEqual(formatTime(new Date('2026-12-23T16:41:00Z')), '24 Dec 2026, 12:41 am');
  assert.strictEqual(formatTime(new Date('2026-12-24T04:00:00Z')), '24 Dec 2026, 12:00 pm');
});
