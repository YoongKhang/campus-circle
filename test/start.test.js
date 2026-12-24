'use strict';

/** Runs the real src/server.js as its own program and looks at how it starts and stops. */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { once } = require('node:events');
const { runApp } = require('../test-support/run-app');

test('starts, says so, and answers health checks without a database', async (t) => {
  const app = await runApp(t);
  const [line] = app.lines();
  assert.equal(line.message, `Campus Circle listening on port ${app.port}`);
  assert.equal(line.settings, 'ssm');
  assert.equal((await fetch(`${app.base}/health`)).status, 200);
  assert.equal(app.errorOutput, '');
});

test('if the port is taken, it says so and stops with code 1', async (t) => {
  const other = net.createServer().listen(0);
  await once(other, 'listening');
  t.after(() => other.close());
  const { port } = other.address();

  const app = await runApp(t, { env: { PORT: String(port) } });
  assert.equal(await app.ended, 1);
  assert.deepEqual(app.lines().map((line) => line.message), [
    `Port ${port} is already in use, so the app cannot start. Stop the other program first.`,
  ]);
  assert.ok(!app.output.includes('listening'));
});

test('a start-up problem names the setting, but never shows a value', async (t) => {
  const problems = [
    // Parameter Store refuses to give this one.
    [{ parameters: { 'session/secret': undefined } }, 'Could not start. Could not read /campuscircle/session/secret from Parameter Store: AccessDeniedException'],
    [{ parameters: { 'db/host': '' } }, 'Could not start. Missing settings: DB_HOST (source: ssm)'],
    [{ env: { CONFIG_SOURCE: 'env', DB_PASSWORD: 'db-password-value' } }, 'Could not start. Missing settings: DB_HOST, DB_NAME, DB_USER, SESSION_SECRET (source: env)'],
    [{ env: { CONFIG_SOURCE: 'something' } }, 'Could not start. CONFIG_SOURCE must be "env" or "ssm"'],
  ];
  await Promise.all(problems.map(async ([options, message]) => {
    const app = await runApp(t, options);
    assert.equal(await app.ended, 1);
    assert.deepEqual(app.lines().map((line) => line.message), [message]);
    assert.ok(!/-value|something/.test(app.output + app.errorOutput));
  }));
});

for (const kind of ['throw', 'promise']) {
  test(`an error outside a request is logged safely and stops the app with code 1 (${kind})`, async (t) => {
    const app = await runApp(t, {
      env: { CRASH: kind },
      nodeOptions: ['--require', path.join(__dirname, '..', 'test-support', 'crash-later.js')],
    });
    assert.equal(await app.ended, 1);
    const last = app.lines().at(-1);
    assert.equal(last.message, 'Unexpected error outside a request, stopping');
    assert.equal(last.errorCode, 'ER_DUP_ENTRY');
    assert.ok(!/mei/.test(app.output + app.errorOutput));
    assert.equal(app.errorOutput, ''); // Node.js printed nothing itself
  });
}
