'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { safePath, KNOWN_WORDS } = require('../src/middleware/request-log');
const { catchLog } = require('../test-support/catch-log');
const { startPretendMysql, SILENT } = require('../test-support/pretend-mysql');

/** The whole app in this program, with a pretend database. */
async function startApp(t) {
  const lines = catchLog(t);
  const mysql = await startPretendMysql(t, (sql) => (sql.startsWith('SELECT') ? [] : undefined));
  db.initPool(mysql.settings);
  t.after(() => db.closePool());
  const app = createApp({ source: 'ssm', sessionSecret: 'only for this test' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { app, lines, mysql, base: `http://127.0.0.1:${server.address().port}` };
}

test('writes one line for each request, without the search words', async (t) => {
  const { base, lines } = await startApp(t);
  await (await fetch(`${base}/login?notice=hello`)).text();
  await wait(20);
  assert.equal(lines.length, 1);
  const { time, ms, code, ...rest } = lines[0];
  assert.deepEqual(rest, { type: 'request', method: 'GET', path: '/login', status: 200 });
  assert.match(time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Number.isInteger(ms));
  assert.match(code, /^[0-9a-f]{10}$/);
});

test('health checks and static files are not logged, and health never uses the database', async (t) => {
  const { base, lines, mysql } = await startApp(t);
  for (const path of ['/health', '/css/app.css', '/favicon.svg', '/vendor/bootstrap-5.3.3.min.css']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  await wait(20);
  assert.deepEqual(lines, []);
  assert.deepEqual(mysql.queries, []);
});

test('logs status 499 when the visitor gives up', async (t) => {
  const { base, lines, mysql } = await startApp(t);
  mysql.answer = () => SILENT;
  const body = 'login=somebody&password=something';
  const request = http.request(`${base}/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  request.on('error', () => {});
  request.end(body);
  while (mysql.queries.length === 0) await wait(5); // the app is waiting for the database
  request.destroy();
  while (lines.length === 0) await wait(5);
  assert.equal(lines[0].status, 499);
  assert.equal(lines[0].path, '/login');
});

test('private parts of an address never reach the log', () => {
  const same = ['/', '/feed', '/posts/57', '/posts/57/comments/9/delete', '/admin/posts/57/keep'];
  for (const path of same) assert.equal(safePath(path), path);
  const changed = {
    '/u/mei': '/u/:username',
    '/u/60123456789/follow': '/u/:username/follow', // a username can be a phone number
    '/u/posts': '/u/:username',
    '/U/mei': '/*/*',
    '/mei@campus.test': '/*',
    '/posts/mei': '/posts/*',
    '/people/60123456789': '/people/*',
    '/%6dei': '/*',
  };
  for (const [path, safe] of Object.entries(changed)) assert.equal(safePath(path), safe);
  assert.ok(safePath('/x'.repeat(5000)).length < 20); // a long address gives a short line
});

test('knows the words of every address in the app', async (t) => {
  const { app } = await startApp(t);
  const paths = app.router.stack
    .flatMap((layer) => layer.handle.stack || [])
    .flatMap((layer) => (layer.route ? [layer.route.path] : []))
    .filter((path) => path !== '/health');
  assert.ok(paths.length > 20);
  for (const word of paths.join('/').split('/')) {
    assert.ok(word.startsWith(':') || KNOWN_WORDS.has(word), `add "${word}" to KNOWN_WORDS`);
  }
});
