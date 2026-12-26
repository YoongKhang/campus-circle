'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const { requestLog } = require('../src/middleware/request-log');
const { notFound, handleError } = require('../src/middleware/errors');
const { catchLog } = require('../test-support/catch-log');

const SECRET = 'mei@campus.test';
const databaseError = (code) => Object.assign(new Error(`Something about ${SECRET}`), { code });

/** A small app with our error pages, where every address gives a different problem. */
async function startApp(t, views = path.join(__dirname, '..', 'src', 'views')) {
  const lines = catchLog(t);
  const printed = t.mock.method(console, 'error', () => {}); // Express would print here
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', views);
  Object.assign(app.locals, { appName: 'Campus Circle', servedBy: 'test' });
  app.locals.file = (address) => address; // the header needs it, and app.js is not used here
  app.use(requestLog);
  app.use(express.urlencoded({ extended: false, limit: '1kb' }));
  app.all('/bug', async () => { throw databaseError('ER_DUP_ENTRY'); });
  app.all('/down', async () => { throw databaseError('PROTOCOL_CONNECTION_LOST'); });
  app.get('/u/:username', (req, res) => res.send('ok'));
  app.post('/form', (req, res) => res.send('ok'));
  app.get('/half', async (req, res) => {
    res.write('<h1>The first half');
    await new Promise((resolve) => setTimeout(resolve, 30));
    throw databaseError('ER_DUP_ENTRY');
  });
  app.use(notFound);
  app.use(handleError);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (address, options) => {
    const response = await fetch(base + address, options);
    const html = await response.text();
    assert.ok(!html.includes(SECRET) && !html.includes('.js'), 'the page shows no technical details');
    return { status: response.status, html, title: /<h1>(.*?)<\/h1>/.exec(html)?.[1] };
  };
  return { get, base, printed, errors: () => lines.filter((line) => line.type === 'error') };
}

const form = (body, type = 'application/x-www-form-urlencoded') => ({
  method: 'POST', body, headers: { 'Content-Type': type },
});

test('each problem has its own page and status', async (t) => {
  const { get, errors } = await startApp(t);
  const pages = [
    [await get('/nothing-here'), 404, 'Not found'],
    [await get('/u/%zz'), 400, 'That address does not work'],
    [await get('/form', form(`text=${'x'.repeat(2000)}`)), 413, 'That is too long'],
    [await get('/form', form('a=1', 'application/x-www-form-urlencoded; charset=made-up')), 415, 'We could not read that'],
  ];
  for (const [page, status, title] of pages) {
    assert.deepEqual([page.status, page.title], [status, title]);
    assert.ok(!page.html.includes('tell us this code'));
  }
  assert.deepEqual(errors(), []); // the visitor's mistakes are not errors of the app
});

test('an unexpected error shows a code, and the log has the same code', async (t) => {
  const { get, errors } = await startApp(t);
  const page = await get('/bug');
  assert.deepEqual([page.status, page.title], [500, 'Something went wrong']);
  const code = /code: <strong>([0-9a-f]{10})<\/strong>/.exec(page.html)[1];
  assert.equal(errors().length, 1);
  assert.equal(errors()[0].code, code);
  assert.equal(errors()[0].errorCode, 'ER_DUP_ENTRY');
});

test('while the database is down, the page says so and has no menu', async (t) => {
  const { get, errors } = await startApp(t);
  const page = await get('/down');
  assert.deepEqual([page.status, page.title], [503, 'We will be right back']);
  assert.ok(!page.html.includes('Log in'));
  assert.match(page.html, /try again in a minute/);
  assert.equal(errors()[0].errorCode, 'PROTOCOL_CONNECTION_LOST');

  // A change may be saved although the answer got lost, so do not say "try again" at once.
  assert.match((await get('/down', { method: 'POST' })).html, /check in a minute, before you try again/);
});

test('an error after the page has started closes the connection and is logged safely', async (t) => {
  const { base, errors, printed } = await startApp(t);
  const response = await fetch(`${base}/half`);
  assert.equal(response.status, 200); // already sent, too late to change
  await assert.rejects(response.text()); // the browser sees that the rest is missing
  assert.equal(errors()[0].message, 'Failed while sending an answer');
  assert.equal(printed.mock.callCount(), 0); // Express did not print the error itself
});

test('if the error page itself is broken, a simple page is sent', async (t) => {
  const { get, errors, printed } = await startApp(t, path.join(__dirname, 'no-such-folder'));
  const page = await get('/bug');
  assert.deepEqual([page.status, page.title], [500, 'Something went wrong']);
  assert.ok(page.html.includes(errors()[0].code));
  assert.equal(errors()[1].message, 'The error page does not work');
  assert.equal(printed.mock.callCount(), 0);
});
