'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const { log, logError } = require('../src/log');
const { catchLog } = require('../test-support/catch-log');

const databaseError = () =>
  Object.assign(new Error("Duplicate entry 'mei@campus.test' for key 'users.uq_users_email'"), {
    code: 'ER_DUP_ENTRY',
    sql: "INSERT INTO users VALUES ('mei', 'mei@campus.test')",
  });

test('an event is one line, even if a value contains a line break', (t) => {
  const lines = catchLog(t);
  log('app', { message: 'one\n{"type":"fake"}', user: undefined });
  assert.equal(lines.length, 1);
  assert.deepEqual(Object.keys(lines[0]), ['time', 'type', 'message']); // undefined is left out
});

test('on AWS an error shows its type, code and place, but never its message', (t) => {
  const lines = catchLog(t, 'ssm');
  const terminal = t.mock.method(console, 'error', () => {});
  logError('Could not save', databaseError(), { post: 5 });

  const { time, at, ...rest } = lines[0];
  assert.deepEqual(rest, {
    type: 'error', message: 'Could not save', post: 5, error: 'Error', errorCode: 'ER_DUP_ENTRY',
  });
  assert.ok(!JSON.stringify(lines).includes('mei'));
  assert.equal(terminal.mock.callCount(), 0);
});

test('on a laptop the terminal also shows the whole error', (t) => {
  const lines = catchLog(t, 'env');
  const terminal = t.mock.method(console, 'error', () => {});
  logError('Could not save', databaseError());
  assert.ok(!JSON.stringify(lines).includes('mei')); // the line itself stays the same
  const shown = terminal.mock.calls[0].arguments[0];
  assert.match(shown, /Duplicate entry 'mei@campus\.test'/);
  assert.match(shown, /log\.test\.js:\d+/);
  assert.ok(!shown.includes('INSERT')); // not the SQL: it can contain password hashes
});

test('a mistake in a page template shows its file and line, on a laptop with the code around it', async (t) => {
  const file = path.join(__dirname, '..', 'src', 'views', 'made-up.ejs');
  const broken = '<h1>Hi</h1>\n<p>\n<%= person.name %>\n</p>';
  const err = await Promise.resolve()
    .then(() => ejs.render(broken, { person: undefined }, { filename: file }))
    .catch((error) => error);

  const lines = catchLog(t, 'ssm');
  logError('Unexpected error', err);
  assert.equal(lines[0].at[0], 'src/views/made-up.ejs:3');

  const terminal = t.mock.method(console, 'error', () => {});
  catchLog(t, 'env');
  logError('Unexpected error', err);
  assert.match(terminal.mock.calls[0].arguments[0], />> 3\| <%= person\.name %>/);
});

test('strange errors do not break the log', (t) => {
  const lines = catchLog(t);
  const words = { name: 'a name with spaces', code: 'mei@campus.test', stack: 'at mei' };
  for (const strange of [undefined, null, 'mei', 42, {}, words]) logError('Strange', strange);
  assert.equal(lines.length, 6);
  assert.ok(!JSON.stringify(lines).includes('mei'));
});
