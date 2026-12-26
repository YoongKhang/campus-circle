'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { logError } = require('../src/log');
const { catchLog } = require('../test-support/catch-log');

/** The real app. With `files`, it shows these made-up pages instead of our own. */
function startApp(t, source, files) {
  db.initPool({ host: '127.0.0.1', port: 1, user: 'nobody', password: 'nothing', database: 'none' });
  t.after(() => db.closePool());
  const app = createApp({ source, sessionSecret: 'only for this test' });
  const show = (page, values) => new Promise((resolve, reject) => {
    app.render(page, values, (err, html) => (err ? reject(err) : resolve(html)));
  });
  if (!files) return { show };

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-circle-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  app.set('views', folder);
  return { show, folder };
}

const errorOf = (promise) => promise.then(() => assert.fail('no error'), (err) => err);

test('on AWS, a part is found once: the page still works when the file is gone', async (t) => {
  const { show, folder } = startApp(t, 'ssm', { 'page.ejs': "<%- include('part') %>", 'part.ejs': 'the part' });
  assert.equal(await show('page'), 'the part');
  fs.rmSync(path.join(folder, 'part.ejs'));
  assert.equal(await show('page'), 'the part');
});

for (const source of ['env', 'ssm']) {
  test(`the same name can be another part in another folder (${source})`, async (t) => {
    const { show } = startApp(t, source, {
      'page.ejs': "<%- include('icon') %>, <%- include('one/card') %>, <%- include('two/card') %>, <%- include('icon') %>",
      'icon.ejs': 'icon of the page',
      'one/card.ejs': "<%- include('icon') %>",
      'one/icon.ejs': 'icon of one',
      'two/card.ejs': "<%- include('icon') %>",
      'two/icon.ejs': 'icon of two',
    });
    const right = 'icon of the page, icon of one, icon of two, icon of the page';
    assert.equal(await show('page'), right);
    assert.equal(await show('page'), right); // now from memory
  });

  test(`a part gets the values of the page and its own, and keeps them to itself (${source})`, async (t) => {
    const { show } = startApp(t, source, {
      'page.ejs': "<% const secret = 1; %><%= word %> <%- include('part', { word: '<b>' }) %> <%= word %> <%- include('part') %>",
      'part.ejs': "[<%= word %> <%= name %> <%= typeof secret %> <%- include('small') %>]",
      'small.ejs': '<%= word %><% word = "changed"; %>',
    });
    assert.equal(
      await show('page', { word: 'A', name: 'mei' }),
      'A [&lt;b&gt; mei undefined &lt;b&gt;] A [A mei undefined A]',
    );
  });

  test(`a mistake in a template names its file and line (${source})`, async (t) => {
    const { show, folder } = startApp(t, source, {
      'page.ejs': "<p>\n</p>\n<%- include('parts/part') %>",
      'parts/part.ejs': '<p>\n<%= missing.name %>\n</p>',
      'no-part.ejs': "<p>\n<%- include('nothing') %>",
    });
    for (let time = 1; time <= 2; time += 1) { // the second time from memory
      const { name, message } = await errorOf(show('page'));
      assert.equal(name, 'ReferenceError');
      assert.ok(message.startsWith(`${path.join(folder, 'page.ejs')}:3\n`));
      assert.ok(message.includes(`${path.join(folder, 'parts', 'part.ejs')}:2\n`));
      assert.ok(message.includes('>> 2| <%= missing.name %>'));
      const { message: noPart } = await errorOf(show('no-part'));
      assert.ok(noPart.startsWith(`${path.join(folder, 'no-part.ejs')}:2\n`));
    }
  });

  test(`the log shows the file and line of a mistake in our own pages (${source})`, async (t) => {
    const { show } = startApp(t, source);
    const err = await errorOf(show('delete', { title: 'Delete post' })); // without the value "kind"
    assert.match(err.message, /kind is not defined/);
    const lines = catchLog(t);
    logError('Unexpected error', err);
    const [place, line] = lines[0].at[0].split(':');
    assert.equal(place, 'src/views/delete.ejs');
    const text = fs.readFileSync(path.join(__dirname, '..', place), 'utf8').split('\n')[line - 1];
    assert.ok(text.includes('<%= kind %>'));
  });
}
