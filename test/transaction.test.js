'use strict';

/**
 * Tests db.transaction() with a pretend pool, so no database is needed. The
 * pretend pool has one connection that writes down everything it is asked to do.
 */
const test = require('node:test');
const assert = require('node:assert');
const mysql = require('mysql2/promise');
const db = require('../src/db');

const error = (code) => Object.assign(new Error(code), { code });

/** `fails` maps a step, such as "ROLLBACK", to the errors it gives, in order. */
function pretendPool(t, fails = {}) {
  const steps = [];
  const step = async (name) => {
    steps.push(name);
    const err = fails[name]?.shift();
    if (err) throw err;
    return [name];
  };
  const connection = {
    connection: { stream: {} }, // the time limit is tested in db-limit.test.js
    beginTransaction: () => step('BEGIN'),
    commit: () => step('COMMIT'),
    rollback: () => step('ROLLBACK'),
    query: (sql) => step(sql),
    release: () => steps.push('give back'),
    destroy: () => steps.push('throw away'),
  };
  t.mock.method(mysql, 'createPool', () => ({
    on() {},
    getConnection: async () => connection,
    query: async () => assert.fail('a query went outside the transaction'),
  }));
  db.initPool({ host: 'localhost' });
  return steps;
}

const saveBoth = async (query) => {
  await query('like');
  return query('notification');
};

test('saves everything on one connection and gives it back', async (t) => {
  const steps = pretendPool(t);
  assert.strictEqual(await db.transaction(saveBoth), 'notification');
  assert.deepStrictEqual(steps, ['BEGIN', 'like', 'notification', 'COMMIT', 'give back']);
});

test('an error undoes everything and still gives the connection back', async (t) => {
  const steps = pretendPool(t, { notification: [error('ER_NO_SUCH_TABLE')] });
  await assert.rejects(db.transaction(saveBoth), { code: 'ER_NO_SUCH_TABLE' });
  assert.deepStrictEqual(steps, ['BEGIN', 'like', 'notification', 'ROLLBACK', 'give back']);
});

test('if the undo fails too, throws the connection away and reports the first error', async (t) => {
  const steps = pretendPool(t, { like: [error('ECONNRESET')], ROLLBACK: [error('EPIPE')] });
  await assert.rejects(db.transaction(saveBoth), { code: 'ECONNRESET' });
  assert.deepStrictEqual(steps, ['BEGIN', 'like', 'ROLLBACK', 'throw away']);
});

test('runs the whole transaction once more after a deadlock, but only once', async (t) => {
  const deadlock = error('ER_LOCK_DEADLOCK');
  const failed = ['BEGIN', 'like', 'notification', 'ROLLBACK', 'give back'];

  const steps = pretendPool(t, { notification: [deadlock] });
  await db.transaction(saveBoth);
  assert.deepStrictEqual(steps, [...failed, 'BEGIN', 'like', 'notification', 'COMMIT', 'give back']);

  t.mock.restoreAll();
  const again = pretendPool(t, { notification: [deadlock, deadlock] });
  await assert.rejects(db.transaction(saveBoth), { code: 'ER_LOCK_DEADLOCK' });
  assert.deepStrictEqual(again, [...failed, ...failed]);
});
