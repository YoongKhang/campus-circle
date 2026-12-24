'use strict';

/**
 * The private S3 (Simple Storage Service) bucket that holds the images. This is
 * the only file that talks to S3.
 *
 * No access keys are in the code or in .env. The AWS package finds the sign-in
 * itself: on a laptop from the profile named in AWS_PROFILE, and on EC2 from the
 * instance role.
 */
const { randomUUID } = require('crypto');
const { Readable } = require('stream');
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { log, logError } = require('./log');

const LINK_LIFE_MS = 15 * 60 * 1000;
const PIECE_BYTES = 64 * 1024;

// In milliseconds. The load balancer gives up after 60 seconds, so a user must have
// an answer within 50. The slowest case is an upload that fails at the last moment,
// then removing what was sent, then the links for the page with the message:
// 40 + 5 + 3 seconds.
const LIMITS = {
  connect: 3000, // to reach S3
  silence: 10000, // an upload in which no data moves
  upload: 40000, // a whole upload, with its second try
  remove: 5000,
  links: 3000,
};

// The AWS package would add a line of its own for each failed upload. Ours say more.
const nothing = () => {};
const QUIET = { trace: nothing, debug: nothing, info: nothing, warn: nothing, error: nothing };

let client = null;
let bucket = null;
let limits = LIMITS;

/** The image could not be saved. Routes turn this into a message for the user. */
class StorageError extends Error {}

// The log shows only an error's code, not its message, so our own errors need one too.
const problem = (message, code) => Object.assign(new Error(message), { code });

/** Called once at the start. Without a bucket the app still works, but without images. */
function initStorage({ region, bucket: name, limits: other = {} }) {
  limits = { ...LIMITS, ...other };
  bucket = name || null;
  client = bucket && new S3Client({
    region,
    maxAttempts: 1, // tryTwice() below does this, because an upload must start again from its first byte
    requestChecksumCalculation: 'WHEN_REQUIRED', // HTTPS already protects the data on its way
    requestHandler: { connectionTimeout: limits.connect },
    logger: QUIET,
  });
  if (!bucket) log('app', { message: 'S3_BUCKET is not set, so images are switched off' });
}

/** A new name for an image, such as posts/57/<random>.jpg. The user's file name is never used. */
function newKey(folder, image) {
  return `${folder}/${randomUUID()}.${image.extension}`;
}

/** Saves an image under `key`, or throws a StorageError. */
async function upload(key, image) {
  try {
    checkBucket();
    await withTimeLimit(limits.upload, (stopAll) =>
      tryTwice(() =>
        // This limit starts again each time some data has moved. A slow connection
        // is fine, a dead one is not.
        withTimeLimit(limits.silence, (stopTry, dataMoved) =>
          client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: inPieces(image.data, dataMoved),
              ContentLength: image.data.length,
              ContentType: image.type,
            }),
            { abortSignal: AbortSignal.any([stopAll, stopTry]) }
          )
        )
      )
    );
  } catch (err) {
    logError('Could not save an image in S3', err, { image: key });
    throw new StorageError('The image could not be saved', { cause: err });
  }
}

/**
 * Deletes an image. It never throws: the user's own action has already succeeded,
 * and the worst result is an unused file in a private bucket. So it only logs.
 */
async function remove(key) {
  try {
    checkBucket();
    await withTimeLimit(limits.remove, (stop) =>
      tryTwice(() =>
        client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: stop })
      )
    );
  } catch (err) {
    logError('Could not delete an image from S3, so it may stay there unused', err, { image: key });
  }
}

/**
 * Makes a pre-signed link for each key: an address that opens one private image
 * for 15 minutes. Our server calculates it and does not contact S3 for it.
 *
 * Also returns `worksUntil`. A link stops working when the sign-in that made it
 * ends, and that can be earlier than 15 minutes.
 */
async function signLinks(keys) {
  checkBucket();
  return withTimeLimit(limits.links, async () => {
    // Ask about the sign-in first. If it is renewed before the links are made, they
    // work longer than we think, never shorter.
    const signIn = await client.config.credentials();
    const madeAt = Date.now();
    const sign = (key) =>
      getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: LINK_LIFE_MS / 1000,
      });
    const urls = await Promise.all(keys.map(sign));
    return { urls, worksUntil: Math.min(madeAt + LINK_LIFE_MS, endOfSignIn(signIn)) };
  });
}

/** When a sign-in ends, in milliseconds. */
function endOfSignIn(signIn) {
  if (signIn.expiration) return signIn.expiration.getTime();
  // A session token means that it does end, but not when. Expect it at any moment.
  return signIn.sessionToken ? 0 : Infinity;
}

function checkBucket() {
  if (!bucket) throw problem('S3_BUCKET is not set', 'NO_S3_BUCKET');
}

/** Hands over the data a piece at a time, and says so whenever S3 is ready for the next one. */
function inPieces(data, dataMoved) {
  function* pieces() {
    for (let at = 0; at < data.length; at += PIECE_BYTES) {
      dataMoved();
      yield data.subarray(at, at + PIECE_BYTES);
    }
  }
  return Readable.from(pieces());
}

/** Tries once more after a problem that may pass. */
async function tryTwice(attempt) {
  try {
    return await attempt();
  } catch (err) {
    // From 400 to 499 S3 has understood and refused, for example "Access Denied".
    // Without a sign-in it would fail again too.
    const status = err.$metadata?.httpStatusCode;
    const refused = (status >= 400 && status < 500) || err.name === 'CredentialsProviderError';
    if (refused) throw err;
    return attempt();
  }
}

/**
 * Runs `work`, but gives up after `ms`. `work` receives a signal that stops its
 * request, and a function that starts the time again.
 */
async function withTimeLimit(ms, work) {
  const stop = new AbortController();
  let timer;
  let restart;
  const timeIsUp = new Promise((resolve, reject) => {
    restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stop.abort();
        reject(problem(`gave up after ${ms / 1000} seconds`, 'S3_TOO_SLOW'));
      }, ms);
    };
  });
  restart();
  try {
    return await Promise.race([work(stop.signal, restart), timeIsUp]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { initStorage, newKey, upload, remove, signLinks, StorageError, LIMITS };
