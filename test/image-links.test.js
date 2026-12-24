'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/storage');
const { addImageLinks, linkCount } = require('../src/image-links');
const { catchLog } = require('../test-support/catch-log');
const { startPretendS3 } = require('../test-support/pretend-s3');

const MINUTE = 60 * 1000;
let start = Date.parse('2027-01-04T02:00:00Z');

/**
 * Connects to a pretend S3 with a sign-in that lasts `signInMinutes`, and a clock
 * that only moves when the test says so.
 */
async function prepare(t, { signInMinutes } = {}) {
  start += 60 * MINUTE; // later than every other test, so that no old link is left
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const s3 = await startPretendS3();
  t.after(() => s3.stop());
  if (signInMinutes) signInFor(signInMinutes);
  storage.initStorage({ region: 'ap-southeast-1', bucket: 'pretend-bucket' });
  return s3;
}

/** The AWS package reads when a sign-in ends from this setting. */
function signInFor(minutes) {
  process.env.AWS_SESSION_TOKEN = 'made-up';
  process.env.AWS_CREDENTIAL_EXPIRATION = new Date(Date.now() + minutes * MINUTE).toISOString();
}

async function linkTo(key) {
  const row = { image_key: key };
  await addImageLinks([row]);
  return row.image_url;
}

test('adds links for images and avatars, and null where there is none', async (t) => {
  await prepare(t);
  const rows = [
    { image_key: 'posts/1/a.jpg', avatar_key: 'avatars/1/b.png' },
    { image_key: null, avatar_key: 'avatars/1/b.png' },
    { username: 'nobody' },
  ];
  await addImageLinks(rows);
  assert.match(rows[0].image_url, /\/posts\/1\/a\.jpg\?.*X-Amz-Expires=900/);
  assert.match(rows[0].avatar_url, /\/avatars\/1\/b\.png\?/);
  assert.equal(rows[1].avatar_url, rows[0].avatar_url);
  assert.equal(rows[1].image_url, null);
  assert.equal(rows[2].image_url, null);
  assert.equal(rows[2].avatar_url, null);
});

test('a link is used again for five minutes', async (t) => {
  await prepare(t);
  const first = await linkTo('posts/1/a.jpg');
  t.mock.timers.setTime(start + 5 * MINUTE - 1000);
  assert.equal(await linkTo('posts/1/a.jpg'), first);
  t.mock.timers.setTime(start + 5 * MINUTE);
  assert.notEqual(await linkTo('posts/1/a.jpg'), first);
});

test('a link is not used again if its sign-in ends within the next five minutes', async (t) => {
  await prepare(t, { signInMinutes: 8 });
  const first = await linkTo('posts/1/a.jpg'); // stops working after 8 minutes, not 15
  t.mock.timers.setTime(start + 3 * MINUTE - 1000);
  assert.equal(await linkTo('posts/1/a.jpg'), first);

  t.mock.timers.setTime(start + 3 * MINUTE);
  signInFor(15); // "aws login" renews the sign-in by itself
  const second = await linkTo('posts/1/a.jpg');
  assert.notEqual(second, first);
  assert.match(second, /X-Amz-Date=20270104T\d{6}Z/);
});

test('a link is never used again if nobody knows when its sign-in ends', async (t) => {
  await prepare(t);
  process.env.AWS_SESSION_TOKEN = 'made-up'; // and no end time
  const first = await linkTo('posts/1/a.jpg');
  t.mock.timers.setTime(start + 1000);
  assert.notEqual(await linkTo('posts/1/a.jpg'), first);
});

test('old links are cleared from memory', async (t) => {
  await prepare(t);
  await addImageLinks(Array.from({ length: 500 }, (_, i) => ({ image_key: `posts/${i}/a.jpg` })));
  assert.ok(linkCount() >= 500);
  t.mock.timers.setTime(start + 5 * MINUTE);
  await linkTo('posts/new/a.jpg');
  assert.equal(linkCount(), 1);
});

test('without a sign-in, pages get no links, and it is logged only every 30 seconds', async (t) => {
  await prepare(t);
  const logged = catchLog(t);
  storage.initStorage({ region: 'ap-southeast-1', bucket: null });
  assert.equal(await linkTo('posts/2/a.jpg'), null);
  assert.equal(await linkTo('posts/2/a.jpg'), null);
  assert.equal(logged.filter((line) => line.type === 'error').length, 1);

  storage.initStorage({ region: 'ap-southeast-1', bucket: 'pretend-bucket' });
  assert.equal(await linkTo('posts/2/a.jpg'), null); // still waiting
  t.mock.timers.setTime(start + 30 * 1000);
  assert.match(await linkTo('posts/2/a.jpg'), /posts\/2\/a\.jpg/);
});
