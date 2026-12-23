'use strict';

// Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const { safeReturnTo } = require('../src/return-to');

test('returns to our own pages that have a Like button', () => {
  for (const address of ['/feed', '/feed?before=80', '/feed?after=12', '/posts/57', '/u/ben', '/u/mei_ling?before=80']) {
    assert.strictEqual(safeReturnTo(address), address);
  }
});

test('sends anything else to the feed', () => {
  const others = [
    'https://evil.example',
    'http://localhost:3000/feed',
    '//evil.example', // browsers read this as https://evil.example
    '/\\evil.example', // and this one too
    '///evil.example/feed',
    'javascript:alert(1)',
    '/feed@evil.example',
    '/feed?before=80&next=//evil.example',
    '/feed?before=80#//evil.example',
    '/feed\r\nLocation: https://evil.example', // an extra header hidden in the address
    '/feed\n',
    ' /feed',
    '/posts/57/../../admin',
    '/posts/abc',
    '/u/',
    '/u/ab', // too short to be a username
    '/u//evil.example',
    '/u/ben/../../admin',
    '/u/ben@evil.example',
    '/u/ben?next=//evil.example',
    '/u/ben/follow',
    '/logout',
    '',
    undefined,
    ['/feed', 'https://evil.example'], // the same field sent twice
  ];
  for (const address of others) {
    assert.strictEqual(safeReturnTo(address), '/feed', `not refused: ${JSON.stringify(address)}`);
  }
});
