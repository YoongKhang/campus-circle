'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { startsWith } = require('../src/models/users');

// In LIKE, % means "any text", _ means "any one character", and \ in front of
// them means "the character itself".
test('a username search adds one wildcard, at the end', () => {
  assert.strictEqual(startsWith('mei'), 'mei%');
});

test('a username search treats _ and % as normal characters', () => {
  assert.strictEqual(startsWith('a_'), 'a\\_%'); // so "a_" cannot match "ab"
  assert.strictEqual(startsWith('100%'), '100\\%%');
  assert.strictEqual(startsWith('%'), '\\%%'); // so "%" cannot match everyone
  assert.strictEqual(startsWith('_a_b'), '\\_a\\_b%');
  assert.strictEqual(startsWith('a\\_'), 'a\\\\\\_%'); // a typed \ cannot cancel ours
});
