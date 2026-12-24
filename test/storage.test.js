'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/storage');
const { catchLog } = require('../test-support/catch-log');
const { startPretendS3, refuse } = require('../test-support/pretend-s3');

const IMAGE = { data: Buffer.alloc(300 * 1024, 'picture '), type: 'image/jpeg', extension: 'jpg' };
const KEY = 'posts/57/test.jpg';
const SAVED = `/pretend-bucket/${KEY}`;
// The same limits as the app, but shorter, so that the tests do not take minutes.
const SHORT = { connect: 300, silence: 300, upload: 1500, remove: 400, links: 300 };

/** Starts a pretend S3 and connects storage.js to it. Returns the errors that were logged. */
async function prepare(t, { limits = SHORT, bucket = 'pretend-bucket' } = {}) {
  const s3 = await startPretendS3();
  t.after(() => s3.stop());
  s3.logged = catchLog(t);
  storage.initStorage({ region: 'ap-southeast-1', bucket, limits });
  return s3;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('saves an image with its type, opens it through a signed link, and deletes it', async (t) => {
  const s3 = await prepare(t);
  await storage.upload(KEY, IMAGE);
  assert.ok(s3.files.get(SAVED).data.equals(IMAGE.data));
  assert.equal(s3.files.get(SAVED).type, 'image/jpeg');

  const { urls } = await storage.signLinks([KEY]);
  assert.equal(new URL(urls[0]).searchParams.get('X-Amz-Expires'), '900'); // 15 minutes, in seconds
  const response = await fetch(urls[0]);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(IMAGE.data));

  await storage.remove(KEY);
  assert.equal(s3.files.size, 0);
  assert.deepEqual(s3.logged, []);
});

test('the name in S3 has the folder and the kind of image, and is different every time', () => {
  const key = storage.newKey('posts/57', IMAGE);
  assert.match(key, /^posts\/57\/[0-9a-f-]{36}\.jpg$/);
  assert.notEqual(key, storage.newKey('posts/57', IMAGE));
});

test('a connection that breaks halfway is tried once more, from the start', async (t) => {
  const s3 = await prepare(t);
  s3.answer = (req) => {
    if (s3.requests.length > 1) return 'as usual';
    req.once('data', () => req.socket.destroy());
  };
  await storage.upload(KEY, IMAGE);
  assert.equal(s3.requests.length, 2);
  assert.ok(s3.files.get(SAVED).data.equals(IMAGE.data));
});

test('an error inside S3 is tried once more, a refusal is not', async (t) => {
  const s3 = await prepare(t);
  s3.answer = (req, res) => refuse(res, 500, 'InternalError');
  await assert.rejects(storage.upload(KEY, IMAGE), storage.StorageError);
  assert.equal(s3.requests.length, 2);

  s3.answer = (req, res) => refuse(res, 403, 'AccessDenied');
  await assert.rejects(storage.upload(KEY, IMAGE), storage.StorageError);
  assert.equal(s3.requests.length, 3);
  assert.equal(s3.logged.at(-1).error, 'AccessDenied');
});

test('an upload stops after the silence limit, twice, when S3 says nothing', async (t) => {
  const s3 = await prepare(t);
  s3.answer = () => 'no answer at all';
  const start = performance.now();
  await assert.rejects(storage.upload(KEY, IMAGE), storage.StorageError);
  const time = performance.now() - start;
  assert.equal(s3.requests.length, 2);
  assert.ok(time > 2 * SHORT.silence - 50 && time < 3 * SHORT.silence, `${time} ms`);
});

/** Reads the upload slowly: one piece, then a pause. After `slowFor` ms it reads at full speed. */
function readSlowly(s3, pause, slowFor = Infinity) {
  s3.answer = async (req, res) => {
    const start = performance.now();
    let bytes = 0;
    try {
      for await (const piece of req) {
        bytes += piece.length;
        if (performance.now() - start < slowFor) await wait(pause);
      }
      s3.received = bytes;
      res.end();
    } catch {
      // the app stopped sending
    }
  };
}

test('a slow upload is not stopped while its data is moving', async (t) => {
  const silence = 1000;
  const s3 = await prepare(t, { limits: { ...SHORT, silence, upload: 20000 } });
  // Linux takes several MB into its own network memory at once, and the app then sees
  // no data moving until that is read. So the image is much larger than that memory,
  // and the slow part ends before only the memory is left to read.
  readSlowly(s3, 10, 3 * silence);
  const image = { ...IMAGE, data: Buffer.alloc(40 * 1024 * 1024, 'picture ') };
  const start = performance.now();
  await storage.upload(KEY, image);
  assert.equal(s3.received, image.data.length);
  assert.equal(s3.requests.length, 1);
  assert.ok(performance.now() - start > 2 * silence); // so the limit did start again each time
});

test('an upload that never ends is stopped by the limit for the whole upload', async (t) => {
  const s3 = await prepare(t);
  readSlowly(s3, 100);
  const start = performance.now();
  await assert.rejects(
    storage.upload(KEY, { ...IMAGE, data: Buffer.alloc(5 * 1024 * 1024) }),
    storage.StorageError
  );
  assert.ok(performance.now() - start < SHORT.upload + 500);
});

test('in the worst case the user has an answer within 50 seconds', () => {
  const { upload, remove, links } = storage.LIMITS;
  assert.ok(upload + remove + links < 50 * 1000);
  assert.equal(storage.LIMITS.silence, 10 * 1000);
});

test('a problem while deleting is logged and not thrown', async (t) => {
  const s3 = await prepare(t);
  s3.answer = (req, res) => refuse(res, 403, 'AccessDenied');
  await storage.remove(KEY);
  s3.answer = () => 'no answer at all';
  await storage.remove(KEY);
  s3.stop();
  await storage.remove(KEY);
  assert.equal(s3.logged.length, 3);
  for (const line of s3.logged) {
    assert.match(line.message, /^Could not delete an image/);
    assert.equal(line.image, KEY);
  }
  assert.equal(s3.logged[1].errorCode, 'S3_TOO_SLOW');
});

test('without a bucket, uploading fails at once and deleting only logs', async (t) => {
  const s3 = await prepare(t, { bucket: null });
  await assert.rejects(storage.upload(KEY, IMAGE), storage.StorageError);
  await storage.remove(KEY);
  assert.equal(s3.requests.length, 0);
});
