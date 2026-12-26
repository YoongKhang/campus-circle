'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');
const express = require('express');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { compressedFiles } = require('../src/compressed-files');
const { catchLog } = require('../test-support/catch-log');

const PUBLIC = path.join(__dirname, '..', 'src', 'public');
const ALL_FILES = fs.readdirSync(PUBLIC, { recursive: true }).map((name) => `/${name.replaceAll('\\', '/')}`);
const TEXT_FILES = ALL_FILES.filter((address) => /\.(css|js|svg)$/.test(address));
const BROWSER = { 'Accept-Encoding': 'gzip, deflate' }; // what browsers send over HTTP

/** Starts an app. ask() gives the answer as it came, because fetch() would unpack it. */
async function start(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return async function ask(address, headers = {}, method = 'GET') {
    const request = http.request({ host: '127.0.0.1', port: server.address().port, path: address, method, headers });
    request.end();
    const [response] = await once(request, 'response');
    const pieces = [];
    for await (const piece of response) pieces.push(piece);
    return { status: response.statusCode, headers: response.headers, body: Buffer.concat(pieces) };
  };
}

function startCampusCircle(t, source = 'ssm') {
  catchLog(t);
  db.initPool({ host: '127.0.0.1', port: 1, user: 'nobody', password: 'nothing', database: 'none' });
  t.after(() => db.closePool());
  return start(t, createApp({ source, sessionSecret: 'only for this test' }));
}

/** A folder with one style file, as on one of our servers. */
function serverFolder(t, text, date) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-circle-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(path.join(folder, 'app.css'), text);
  fs.utimesSync(path.join(folder, 'app.css'), date, date);
  return folder;
}

const startFolder = (t, folder) => start(t, express().use(compressedFiles(folder), express.static(folder)));

test('every text file is sent compressed, also with ?v= in the address', async (t) => {
  const ask = await startCampusCircle(t);
  assert.ok(TEXT_FILES.includes('/css/app.css') && TEXT_FILES.includes('/js/like.js'));
  assert.ok(TEXT_FILES.includes('/favicon.svg') && TEXT_FILES.includes('/vendor/bootstrap-5.3.3.min.css'));
  for (const address of TEXT_FILES) {
    const normal = await ask(address);
    assert.equal(normal.headers['content-encoding'], undefined);
    for (const ending of ['', '?v=1a2b3c4d']) {
      const { status, headers, body } = await ask(address + ending, BROWSER);
      assert.equal(status, 200);
      assert.equal(headers['content-encoding'], 'gzip', address + ending);
      assert.equal(headers['content-length'], String(body.length));
      assert.ok(body.length < normal.body.length);
      assert.deepEqual(zlib.gunzipSync(body), fs.readFileSync(path.join(PUBLIC, address)));
      // Everything else is the same as for the normal copy.
      for (const name of ['content-type', 'cache-control', 'vary']) {
        assert.equal(headers[name], normal.headers[name], `${name} of ${address}`);
      }
    }
  }
});

test('a browser that does not ask for gzip gets the normal file', async (t) => {
  const ask = await startCampusCircle(t);
  const compressed = await ask('/css/app.css', BROWSER);
  for (const encoding of [undefined, 'br', 'identity', 'gzip;q=0, br']) {
    const { status, headers, body } = await ask('/css/app.css', encoding ? { 'Accept-Encoding': encoding } : {});
    assert.equal(status, 200);
    assert.equal(headers['content-encoding'], undefined);
    assert.equal(headers.vary, 'Accept-Encoding');
    assert.notEqual(headers.etag, compressed.headers.etag);
    assert.deepEqual(body, fs.readFileSync(path.join(PUBLIC, 'css', 'app.css')));
  }
});

test('a browser with the right copy hears "not changed", and HEAD has no content', async (t) => {
  const ask = await startCampusCircle(t);
  const { headers: first, body } = await ask('/css/app.css', BROWSER);
  const same = await ask('/css/app.css', { ...BROWSER, 'If-None-Match': first.etag });
  assert.deepEqual([same.status, same.body.length], [304, 0]);
  for (const name of ['etag', 'vary', 'cache-control']) assert.equal(same.headers[name], first[name]);

  const other = await ask('/css/app.css', { ...BROWSER, 'If-None-Match': '"another"' });
  assert.deepEqual([other.status, other.body.length], [200, body.length]);
  // The ETag of the compressed copy does not fit the normal one.
  assert.equal((await ask('/css/app.css', { 'If-None-Match': first.etag })).status, 200);

  const head = await ask('/css/app.css', BROWSER, 'HEAD');
  assert.deepEqual([head.status, head.body.length], [200, 0]);
  delete head.headers.date;
  delete first.date;
  assert.deepEqual(head.headers, first);
});

test('two servers give the same ETag for the same file, and another one for a changed file', async (t) => {
  const etag = async (text, date) => {
    const ask = await startFolder(t, serverFolder(t, text, new Date(date)));
    return (await ask('/app.css', BROWSER)).headers.etag;
  };
  const first = await etag('body { color: red }', '2026-12-26');
  assert.equal(await etag('body { color: red }', '2026-12-27'), first);
  assert.notEqual(await etag('body { color: tan }', '2026-12-26'), first);
});

test('the files are compressed once at the start and sent from memory', async (t) => {
  const folder = serverFolder(t, 'body { color: red }', new Date());
  const ask = await startFolder(t, folder);
  fs.rmSync(path.join(folder, 'app.css'));
  assert.equal(zlib.gunzipSync((await ask('/app.css', BROWSER)).body).toString(), 'body { color: red }');
});

test('pictures, fonts, pages, missing files and other methods stay as they are', async (t) => {
  const ask = await startCampusCircle(t);
  for (const address of ALL_FILES.filter((name) => /\.(webp|jpg|woff2)$/.test(name))) {
    const { status, headers, body } = await ask(address, BROWSER);
    assert.deepEqual([status, headers['content-encoding'], headers.vary], [200, undefined, undefined], address);
    assert.equal(body.length, fs.statSync(path.join(PUBLIC, address)).size);
  }
  for (const [address, method] of [['/css/none.css', 'GET'], ['/css/none.css?v=1a2b3c4d', 'GET'], ['/css/app.css', 'POST']]) {
    const { status, headers, body } = await ask(address, BROWSER, method);
    assert.deepEqual([status, headers['content-encoding']], [404, undefined], `${method} ${address}`);
    assert.equal(headers['cache-control'], 'no-store');
    assert.match(body.toString(), /<h1>Not found<\/h1>/);
  }
});

test('on a laptop nothing is compressed, so a changed file shows after a refresh', async (t) => {
  const ask = await startCampusCircle(t, 'env');
  const { headers, body } = await ask('/css/app.css', BROWSER);
  assert.deepEqual([headers['content-encoding'], headers.vary], [undefined, undefined]);
  assert.deepEqual(body, fs.readFileSync(path.join(PUBLIC, 'css', 'app.css')));
});
