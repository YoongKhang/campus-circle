'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { compressedFiles } = require('../src/compressed-files');
const { fileVersions } = require('../src/file-versions');
const { catchLog } = require('../test-support/catch-log');

const PUBLIC = path.join(__dirname, '..', 'src', 'public');
const VIEWS = path.join(__dirname, '..', 'src', 'views');
const ALL_FILES = fs.readdirSync(PUBLIC, { recursive: true })
  .map((name) => `/${name.replaceAll('\\', '/')}`)
  .filter((address) => path.extname(address));
const OUR_CODE = ALL_FILES.filter((address) => /^\/(css|js)\//.test(address));

const MONTH = 'public, max-age=2592000, immutable';
const YEAR = 'public, max-age=31536000, immutable';
const HOUR = 'public, max-age=3600';
const ASK_AGAIN = 'no-cache';

const versionOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);
const rightAddress = (address) => `${address}?v=${versionOf(fs.readFileSync(path.join(PUBLIC, address)))}`;

/** Starts an app. times() gives the Cache-Control of the compressed and of the normal copy. */
async function start(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const ask = async (address, encoding) => {
    const response = await fetch(base + address, { headers: { 'Accept-Encoding': encoding } });
    return { status: response.status, headers: response.headers, text: await response.text() };
  };
  const times = async (address) => {
    const [compressed, normal] = [await ask(address, 'gzip'), await ask(address, 'identity')];
    assert.deepEqual([compressed.status, normal.status], [200, 200], address);
    assert.equal(normal.headers.get('content-encoding'), null);
    return {
      isCompressed: compressed.headers.get('content-encoding') === 'gzip',
      both: [compressed.headers.get('cache-control'), normal.headers.get('cache-control')],
    };
  };
  return { ask, times };
}

function startCampusCircle(t, source = 'ssm') {
  catchLog(t);
  db.initPool({ host: '127.0.0.1', port: 1, user: 'nobody', password: 'nothing', database: 'none' });
  t.after(() => db.closePool());
  return start(t, createApp({ source, sessionSecret: 'only for this test' }));
}

test('our own files may be kept for a year, but only with the right version', async (t) => {
  const { times } = await startCampusCircle(t);
  assert.ok(OUR_CODE.includes('/css/app.css') && OUR_CODE.includes('/js/like.js'));
  for (const address of OUR_CODE) {
    const right = rightAddress(address);
    // The compressed and the normal copy always get the same answer.
    assert.deepEqual(await times(right), { isCompressed: true, both: [YEAR, YEAR] }, right);
    for (const ending of ['', '?v=', '?v=00000000', '?v=00000000&v=00000000', `?w=${right.slice(-8)}`]) {
      const wrong = address + ending;
      assert.deepEqual(await times(wrong), { isCompressed: true, both: [ASK_AGAIN, ASK_AGAIN] }, wrong);
    }
  }
});

test('Bootstrap and the fonts may be kept for 30 days, pictures and the icon for an hour', async (t) => {
  const { times } = await startCampusCircle(t);
  for (const address of ALL_FILES.filter((name) => !OUR_CODE.includes(name))) {
    const time = address.startsWith('/vendor/') ? MONTH : HOUR;
    for (const ending of ['', '?v=00000000']) {
      assert.deepEqual((await times(address + ending)).both, [time, time], address + ending);
    }
  }
});

test('during an update, a server never lets a browser keep the wrong file', async (t) => {
  const startServer = async (text) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-circle-'));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    fs.writeFileSync(path.join(folder, 'app.css'), text);
    const { file, cacheTime } = fileVersions(folder, { onAws: true });
    const app = express().use(cacheTime, compressedFiles(folder), express.static(folder));
    return { ...(await start(t, app)), address: file('/app.css') };
  };
  const [older, newer] = [await startServer('body { color: red }'), await startServer('body { color: tan }')];
  assert.notEqual(older.address, newer.address);
  assert.equal(newer.address, `/app.css?v=${versionOf('body { color: tan }')}`);
  assert.deepEqual((await older.times(older.address)).both, [YEAR, YEAR]);
  assert.deepEqual((await newer.times(newer.address)).both, [YEAR, YEAR]);
  assert.deepEqual((await older.times(newer.address)).both, [ASK_AGAIN, ASK_AGAIN]);
  assert.deepEqual((await newer.times(older.address)).both, [ASK_AGAIN, ASK_AGAIN]);
});

test('the pages use the addresses with a version on AWS, and the plain ones on a laptop', async (t) => {
  const addresses = async (source) => {
    const { ask } = await startCampusCircle(t, source);
    const { text } = await ask('/login', 'identity');
    return [...text.matchAll(/(?:src|href)="(\/(?:css|js)\/[^"]*)"/g)].map((match) => match[1]);
  };
  const plain = await addresses('env');
  assert.ok(plain.includes('/css/app.css') && plain.includes('/js/send-form.js'));
  assert.deepEqual(await addresses('ssm'), plain.map(rightAddress));
});

test('every .css and .js file in the pages goes through file(), and exists', () => {
  const found = new Set();
  for (const name of fs.readdirSync(VIEWS, { recursive: true }).filter((view) => view.endsWith('.ejs'))) {
    const text = fs.readFileSync(path.join(VIEWS, name), 'utf8');
    assert.doesNotMatch(text, /(src|href)="\/(css|js)\//, `${name} has an address without file()`);
    for (const [, address] of text.matchAll(/<%= file\('([^']+)'\) %>/g)) found.add(address);
  }
  assert.deepEqual([...found].sort(), OUR_CODE.sort());
});

test('a missing file with a version is never kept', async (t) => {
  const { ask } = await startCampusCircle(t);
  for (const address of ['/js/none.js?v=1a2b3c4d', '/vendor/none.css', '/img/none.webp']) {
    const { status, headers } = await ask(address, 'gzip');
    assert.deepEqual([status, headers.get('cache-control')], [404, 'no-store'], address);
  }
});

test('on a laptop the browser asks for our files every time, as before', async (t) => {
  const { times } = await startCampusCircle(t, 'env');
  for (const address of ALL_FILES) {
    const time = address.startsWith('/vendor/') ? MONTH : 'public, max-age=0';
    assert.deepEqual(await times(address), { isCompressed: false, both: [time, time] }, address);
  }
  assert.deepEqual((await times(rightAddress('/css/app.css'))).both, ['public, max-age=0', 'public, max-age=0']);
});
