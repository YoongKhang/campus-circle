'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const db = require('../src/db');
const { createApp } = require('../src/app');

/** Shows a page, changes its files, and shows it again. Nothing connects to a database. */
async function showChangeShow(t, source) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-circle-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const write = (word) => {
    fs.writeFileSync(path.join(folder, 'page.ejs'), `${word} page, <%- include('part') %>`);
    fs.writeFileSync(path.join(folder, 'part.ejs'), `${word} part`);
  };

  db.initPool({ host: '127.0.0.1', port: 1, user: 'nobody', password: 'nothing', database: 'none' });
  t.after(() => db.closePool());
  const app = createApp({ source, sessionSecret: 'only for this test' });
  app.set('views', folder);
  const show = () => new Promise((resolve, reject) => {
    app.render('page', (err, html) => (err ? reject(err) : resolve(html)));
  });

  write('old');
  const before = await show();
  write('new');
  return [before, await show()];
}

test('on a laptop, a changed page template shows after a refresh', async (t) => {
  assert.deepEqual(await showChangeShow(t, 'env'), ['old page, old part', 'new page, new part']);
});

test('on AWS, page templates are kept in memory', async (t) => {
  assert.deepEqual(await showChangeShow(t, 'ssm'), ['old page, old part', 'old page, old part']);
});
