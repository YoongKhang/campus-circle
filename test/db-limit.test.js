'use strict';

/**
 * What happens when the database is silent, slow or gone. The real mysql2 package
 * talks to a pretend MySQL. The app waits 10 seconds; here it is half a second.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { catchLog } = require('../test-support/catch-log');
const { startPretendMysql, SILENT, SILENT_HALFWAY } = require('../test-support/pretend-mysql');

const LIMIT = 500;
const isSilent = { code: 'DATABASE_SILENT' };

async function prepare(t, answer) {
  const lines = catchLog(t);
  const mysql = await startPretendMysql(t, answer);
  db.initPool(mysql.settings, { limit: LIMIT });
  t.after(() => db.closePool());
  return Object.assign(mysql, { lines });
}

/** Runs `work`, which must fail with a time-out, and returns how many limits it took. */
async function timeOut(work) {
  const start = performance.now();
  await assert.rejects(work, isSilent);
  return (performance.now() - start) / LIMIT;
}

/** Waits until the pretend MySQL sees this many open connections. */
async function untilOpen(mysql, count) {
  for (let i = 0; i < 100 && mysql.open.size !== count; i++) await wait(10);
  assert.equal(mysql.open.size, count);
}

test.before(async (t) => {
  // The first connection is slow, because Node.js still has to load some code for it.
  const mysql = await startPretendMysql(t);
  db.initPool(mysql.settings);
  await db.query('SELECT 1');
  await db.closePool();
});

for (const [name, answer] of [['silent', SILENT], ['silent halfway through its answer', SILENT_HALFWAY]]) {
  test(`${name}: the query fails, and its connection is closed and not used again`, async (t) => {
    const mysql = await prepare(t, (sql) => (sql === 'SELECT slow' ? answer : [{ id: 1 }]));
    await db.query('SELECT 1');
    const [first] = mysql.open;

    const limits = await timeOut(db.query('SELECT slow'));
    assert.ok(limits > 0.9 && limits < 2, `${limits} limits`);
    await untilOpen(mysql, 0);

    const start = performance.now();
    assert.deepEqual(await db.query('SELECT 2'), [{ id: 1 }]);
    assert.ok(performance.now() - start < LIMIT); // it did not wait for the old query
    assert.ok(!mysql.open.has(first));
  });
}

test('a slow answer within the limit is fine, and the connection stays', async (t) => {
  const mysql = await prepare(t);
  const [connection] = await Promise.all([db.getPool().getConnection(), wait(0)]);
  connection.release();
  const [first] = mysql.open;
  mysql.answer = () => {
    setTimeout(() => {
      first.sequenceId = 1; // the answer to a command starts at 1
      first.writeOk({ affectedRows: 1 });
      first.sequenceId = 0;
    }, LIMIT / 2);
    return SILENT;
  };
  assert.equal((await db.query('UPDATE posts')).affectedRows, 1);
  await wait(LIMIT); // the old timer must not close it later
  assert.deepEqual([...mysql.open], [first]);
});

test('a time-out in a transaction closes the connection, and nothing is tried again', async (t) => {
  const mysql = await prepare(t);
  for (const step of ['START TRANSACTION', 'INSERT like', 'COMMIT']) {
    mysql.queries.length = 0;
    mysql.answer = (sql) => (sql === step ? SILENT : undefined);
    const limits = await timeOut(db.transaction((query) => query('INSERT like')));
    assert.ok(limits < 2, `${step}: ${limits} limits`); // "undo" does not wait again
    // A COMMIT may be saved although the answer never came, so it must be sent only once.
    assert.equal(mysql.queries.filter((sql) => sql === step).length, 1);
    assert.equal(mysql.queries.at(-1), step);
    await untilOpen(mysql, 0);
  }
});

test('a new connection that is silent from the start is closed too', async (t) => {
  const mysql = await prepare(t);
  mysql.answerSet = () => SILENT;
  assert.ok((await timeOut(db.query('SELECT 1'))) < 2);
  await untilOpen(mysql, 0);
});

test('when all connections are busy, waiting for a free one has the same limit', async (t) => {
  const mysql = await prepare(t, () => SILENT);
  const start = performance.now();
  const results = await Promise.allSettled(Array.from({ length: 60 }, () => db.query('SELECT 1')));
  // Ten got a connection and no answer. The others never got a connection.
  const codes = results.map(({ reason }) => reason.code);
  assert.deepEqual(codes, [
    ...Array(10).fill('DATABASE_SILENT'),
    ...Array(50).fill('NO_FREE_CONNECTION'),
  ]);
  assert.ok(performance.now() - start < 3 * LIMIT);

  mysql.answer = () => [{ id: 1 }];
  await wait(LIMIT);
  const again = await Promise.all(Array.from({ length: 30 }, () => db.query('SELECT 1')));
  assert.equal(again.length, 30); // no connection got lost
  assert.ok(mysql.open.size <= 10);
});

test('reading a login session has the limit too, and the visitor gets a page', async (t) => {
  const mysql = await prepare(t);
  const app = createApp({ source: 'ssm', sessionSecret: 'secret' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { sign } = require('cookie-signature');
  const cookie = `cc.sid=${encodeURIComponent(`s:${sign('some-session', 'secret')}`)}`;

  mysql.answer = () => SILENT;
  const start = performance.now();
  const response = await fetch(`${base}/feed`, { headers: { cookie } });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /We will be right back/);
  assert.ok(performance.now() - start < 3 * LIMIT);
  assert.equal(mysql.queries.length, 1);
  assert.match(mysql.queries[0], /FROM `sessions`/);
  await untilOpen(mysql, 0);
});

test('connections that break while nobody uses them are not a crash', async (t) => {
  const mysql = await prepare(t, () => [{ id: 1 }]);
  const useAll = () => Promise.all(Array.from({ length: 30 }, () => db.query('SELECT 1')));
  // An error outside a request would stop the app. Here it would fail this test.
  const breaks = {
    'closed politely': (stream) => stream.end(),
    'cut off': (stream) => stream.resetAndDestroy(),
    'MySQL says "idle too long" and closes': (stream) => {
      const text = Buffer.from('#HY000The client was disconnected');
      stream.write(Buffer.from([text.length + 3, 0, 0, 0, 0xff, 0xbf, 0x0f]));
      stream.end(text);
    },
    'nonsense, twice': (stream) => {
      stream.write(Buffer.from([1, 0, 0, 0, 7, 1, 0, 0, 0, 7]));
      setTimeout(() => stream.resetAndDestroy(), 20);
    },
  };
  for (const [name, breakIt] of Object.entries(breaks)) {
    await useAll();
    assert.equal(mysql.open.size, 10);
    for (const connection of [...mysql.open]) breakIt(connection.stream);
    await untilOpen(mysql, 0);
    await wait(50);
    assert.equal((await useAll()).length, 30, name);
  }
  assert.deepEqual(mysql.lines, []);
});

test('a second error of a broken connection is not a crash either', async (t) => {
  await prepare(t);
  const connection = await db.getPool().getConnection();
  connection.release();
  const lost = new Error('lost');
  connection.connection.emit('error', lost);
  connection.connection.emit('error', lost); // would throw if nobody listened
});

test('the app can stop while its database connections are broken', async (t) => {
  const mysql = await prepare(t, () => [{ id: 1 }]);
  await db.query('SELECT 1');
  mysql.stop();
  await db.closePool(); // must not fail
});
