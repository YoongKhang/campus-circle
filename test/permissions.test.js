'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { canDelete } = require('../src/permissions');

test('only the writer and admins can delete', () => {
  const item = { user_id: 2 };
  assert.strictEqual(canDelete({ user_id: 2, role: 'user' }, item), true);
  assert.strictEqual(canDelete({ user_id: 1, role: 'admin' }, item), true);
  assert.strictEqual(canDelete({ user_id: 3, role: 'user' }, item), false);
});
