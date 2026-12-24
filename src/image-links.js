'use strict';

/**
 * Gives pages the links to their images. The bucket is private, so each image
 * needs a pre-signed link (see signLinks in storage.js).
 *
 * Signing 40 links takes longer than the rest of a feed page. So a link is kept in
 * memory for five minutes and used again on other pages.
 */
const { signLinks } = require('./storage');
const { logError } = require('./log');

const FIVE_MINUTES = 5 * 60 * 1000;
const PAUSE_MS = 30 * 1000;

const links = new Map(); // S3 key -> { url, reuseUntil }
let pausedUntil = 0;

/**
 * Adds image_url and avatar_url to rows from MySQL that have an image_key or an
 * avatar_key. Without a link the value is null, and the page shows something else.
 */
async function addImageLinks(rows) {
  const keys = new Set(rows.flatMap((row) => [row.image_key, row.avatar_key]).filter(Boolean));
  const urls = await linksFor([...keys]);
  for (const row of rows) {
    row.image_url = urls.get(row.image_key) || null;
    row.avatar_url = urls.get(row.avatar_key) || null;
  }
}

/** Returns a Map from key to link. It never throws: a page must also load without S3. */
async function linksFor(keys) {
  const now = Date.now();
  const canReuse = (key) => links.has(key) && now < links.get(key).reuseUntil;
  const urls = new Map(keys.filter(canReuse).map((key) => [key, links.get(key).url]));
  const missing = keys.filter((key) => !canReuse(key));
  if (missing.length === 0 || now < pausedUntil) return urls;

  try {
    const signed = await signLinks(missing);
    clearOldLinks(now);
    // Use a link again for five minutes, but never one that may stop working within
    // the next five: the reader needs time to scroll to the image.
    const reuseUntil = Math.min(now + FIVE_MINUTES, signed.worksUntil - FIVE_MINUTES);
    missing.forEach((key, i) => {
      urls.set(key, signed.urls[i]);
      links.set(key, { url: signed.urls[i], reuseUntil });
    });
  } catch (err) {
    // Usually nobody is signed in to AWS. Wait before trying again, so that not
    // every page is slowed down and the log does not fill up.
    pausedUntil = now + PAUSE_MS;
    logError('Could not make image links, next try in 30 seconds', err);
  }
  return urls;
}

/** Runs whenever links are added, so the list cannot keep growing. */
function clearOldLinks(now) {
  for (const [key, link] of links) {
    if (now >= link.reuseUntil) links.delete(key);
  }
}

module.exports = { addImageLinks, linkCount: () => links.size };
