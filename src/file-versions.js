'use strict';

/**
 * Decides how long a browser may keep our files without asking again. All these
 * times are in this file and nowhere else.
 *
 * On AWS, the addresses of our own .css and .js files have a version, such as
 * /css/app.css?v=1a2b3c4d. It is the start of the file's hash, a code that is
 * calculated from the content. A changed file has a new address, so a browser may
 * keep the old one for a year.
 */
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const TIMES = {
  vendor: 'public, max-age=2592000, immutable', // 30 days: the version is in the file name
  rightVersion: 'public, max-age=31536000, immutable', // a year
  otherVersion: 'no-cache', // the browser may keep it, but asks every time whether it changed
  picture: 'public, max-age=3600', // an hour, because the address stays the same
};

/** The first characters of the hash of a file. */
function versionOf(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
}

function fileVersions(folder, { onAws }) {
  const versions = new Map(); // the address, such as /css/app.css -> its version, or null for a picture
  if (onAws) {
    for (const name of fs.readdirSync(folder, { recursive: true })) {
      const type = path.extname(name);
      if (!type) continue; // a folder
      const address = `/${name.replaceAll('\\', '/')}`; // Windows writes css\app.css
      versions.set(address, ['.css', '.js'].includes(type) ? versionOf(path.join(folder, name)) : null);
    }
  }

  /** The pages use this for the address of each .css and .js file. */
  function file(address) {
    const version = versions.get(address);
    return version ? `${address}?v=${version}` : address;
  }

  function timeFor({ path: address, query }) {
    if (address.startsWith('/vendor/')) return TIMES.vendor;
    if (!versions.has(address)) return undefined; // a page, a missing file, or the app runs on a laptop
    if (versions.get(address) === null) return TIMES.picture;
    // During an update there are old and new servers, and an old one can be asked for
    // a new address. It has only the old file, so a browser must not keep that for a year.
    return query.v === versions.get(address) ? TIMES.rightVersion : TIMES.otherVersion;
  }

  /** Runs before the lines that send files, so the compressed and the normal copy get the same time. */
  function cacheTime(req, res, next) {
    const time = timeFor(req);
    if (time) res.set('Cache-Control', time);
    next();
  }

  return { file, cacheTime };
}

module.exports = { fileVersions };
