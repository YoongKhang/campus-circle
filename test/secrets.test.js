'use strict';

/**
 * Nothing private may reach the log. This runs the real app with the settings it has
 * on AWS, uses it with private data, and then searches everything it has written.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword } = require('../src/passwords');
const { runApp } = require('../test-support/run-app');
const { startPretendMysql } = require('../test-support/pretend-mysql');

const SECRETS = {
  username: 'mei_private',
  email: 'mei.private@campus.test',
  password: 'Correct-Horse-7',
  'post text': 'my private post text',
  comment: 'my private comment',
  bio: 'my private bio',
  'search words': 'privatesearch',
  'visitor address': '203.0.113.77',
  'database password': 'db-password-value',
  'session secret': 'session-secret-value',
  'image name': '0b5c6f3e-1111-4222-8333-444455556666', // part of the S3 link
  'S3 link': 'X-Amz-Signature',
  SQL: 'SELECT ',
};

/** A pretend database with one user, one post and the login sessions. */
async function startDatabase(t) {
  const passwordHash = await hashPassword(SECRETS.password);
  const sessions = new Map();
  const user = {
    user_id: 7, username: SECRETS.username, email: SECRETS.email, role: 'admin', unread_count: 1,
    password_hash: passwordHash, bio: SECRETS.bio, avatar_key: `avatars/7/${SECRETS['image name']}.jpg`,
    follower_count: 0, following_count: 0, followed_by_me: 0,
  };
  const post = {
    ...user, post_id: 57, content: SECRETS['post text'], image_key: null, is_flagged: 0,
    created_at: new Date(), like_count: 0, comment_count: 0, liked_by_me: 0,
  };

  const normal = (sql) => {
    if (sql.includes('INTO `sessions`')) {
      const [, id, data] = /VALUES \('([^']+)', \d+, '(.*?)'\) ON DUPLICATE/.exec(sql);
      sessions.set(id, data.replaceAll('\\"', '"'));
      return undefined;
    }
    if (sql.includes('FROM `sessions`')) {
      const id = /= '([^']+)'/.exec(sql)[1];
      return sessions.has(id) ? [{ data: sessions.get(id), expires: 4000000000 }] : [];
    }
    if (!sql.trim().startsWith('SELECT')) return undefined;
    if (sql.includes('FROM posts')) return [post];
    if (sql.includes('FROM comments c\n')) return [];
    if (sql.includes('FROM users')) return sql.includes("'mei") || sql.includes('= 7') ? [user] : [];
    return [];
  };
  // The worst error message there can be: it repeats the whole query with all values.
  const refuse = (sql) => Object.assign(new Error(`Duplicate entry: ${sql}`), { errno: 1105 });

  const mysql = await startPretendMysql(t, normal);
  mysql.sessions = sessions;
  mysql.modes = {
    normal,
    'the session works, everything else fails': (sql) => (/`sessions`|unread_count/.test(sql) ? normal(sql) : refuse(sql)),
    'everything fails': refuse,
  };
  return mysql;
}

/** All the ways a value could be written, so that hiding it by accident does not count. */
function spellings(value) {
  const bytes = Buffer.from(value);
  return [value, encodeURIComponent(value), value.replaceAll(' ', '+'), JSON.stringify(value).slice(1, -1),
    bytes.toString('base64').slice(0, -4), bytes.toString('hex')].map((text) => text.toLowerCase());
}

test('no private data reaches the log, whatever goes wrong', async (t) => {
  const mysql = await startDatabase(t);
  const app = await runApp(t, { env: { DB_PORT: String(mysql.settings.port) } });

  let cookie = '';
  const ask = async (address, fields) => {
    const response = await fetch(app.base + address, {
      method: fields ? 'POST' : 'GET',
      body: fields && new URLSearchParams(fields),
      headers: { cookie, 'X-Forwarded-For': SECRETS['visitor address'], 'User-Agent': SECRETS.email },
      redirect: 'manual',
    });
    const html = await response.text();
    const newCookie = response.headers.get('set-cookie')?.split(';')[0];
    return { status: response.status, html, newCookie };
  };
  const useEverything = async () => [
    await ask('/feed'),
    await ask(`/u/${SECRETS.username}`),
    await ask(`/people?q=${SECRETS['search words']}`),
    await ask(`/${SECRETS.email}`), // typed into the address bar
    await ask('/posts/57'),
    await ask('/posts', { postText: SECRETS['post text'] }),
    await ask('/posts/57/comments', { commentText: SECRETS.comment }),
    await ask('/bio', { bio: SECRETS.bio }),
    await ask('/posts/57/delete', { returnTo: `/u/${SECRETS.username}` }),
  ];
  const { username, email, password } = SECRETS;
  const signup = () => ask('/signup', { username, email, password, confirmPassword: password });

  // Sign up, also with an email that is taken: MySQL's message then contains it.
  assert.equal((await signup()).status, 302);
  mysql.answer = () => Object.assign(
    new Error(`Duplicate entry '${email}' for key 'users.uq_users_email'`), { errno: 1062 }
  );
  const taken = await signup();
  assert.equal(taken.status, 422);
  assert.match(taken.html, /That email is already taken/);
  mysql.answer = mysql.modes.normal;

  // Log in, and type the password in the name box by mistake.
  assert.equal((await ask('/login', { login: password, password })).status, 401);
  assert.equal((await ask('/login', { login: email, password: `${password}x` })).status, 401);
  const login = await ask('/login', { login: email, password });
  assert.equal(login.status, 302);
  cookie = login.newCookie;

  const statuses = {};
  for (const [name, answer] of Object.entries(mysql.modes)) {
    mysql.answer = answer;
    statuses[name] = (await useEverything()).map((page) => page.status);
    // The same forms without a login, while MySQL refuses.
    const mine = cookie;
    cookie = '';
    if (name !== 'normal') {
      assert.equal((await signup()).status, 500);
      assert.equal((await ask('/login', { login: email, password })).status, 500);
    }
    cookie = mine;
  }
  mysql.stop();
  assert.equal((await ask('/feed')).status, 503);

  // Make sure that the test really went through these pages, and that they failed when they should.
  assert.deepEqual(statuses, {
    normal: [200, 200, 200, 404, 200, 302, 302, 302, 302],
    'the session works, everything else fails': [500, 500, 500, 404, 500, 500, 500, 500, 500],
    'everything fails': Array(9).fill(500),
  });
  const lines = app.lines();
  const errors = lines.filter((line) => line.type === 'error');
  assert.ok(errors.length > 20);
  const inOurCode = errors.filter((line) => line.message === 'Unexpected error');
  assert.ok(inOurCode.every((line) => line.at.length > 1), 'each error says where it happened');
  const actions = lines.filter((line) => line.type === 'action').map(({ time, code, ...rest }) => rest);
  assert.deepEqual(actions, [
    { type: 'action', action: 'sign-up', user: 1 },
    { type: 'action', action: 'log-in-failed' },
    { type: 'action', action: 'log-in-failed', account: 7 },
    { type: 'action', action: 'log-in', user: 7 },
    { type: 'action', action: 'delete-post', user: 7, as: 'owner', post: 57 },
  ]);

  const written = (app.output + app.errorOutput).toLowerCase();
  const secrets = { ...SECRETS, cookie: cookie.split('=')[1] };
  [...mysql.sessions.keys()].forEach((id, i) => (secrets[`session ID ${i + 1}`] = id));
  assert.ok(mysql.sessions.size >= 2);
  for (const [name, value] of Object.entries(secrets)) {
    for (const text of spellings(value)) assert.ok(!written.includes(text), `the log contains the ${name}`);
  }
  assert.equal(app.errorOutput, '');
});
