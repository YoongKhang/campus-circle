'use strict';

/**
 * Sends our .css, .js and .svg files compressed with gzip, to browsers that ask for it.
 *
 * All files are compressed once, when the app starts, and stay in memory. Doing it
 * for each request would cost processor time, and the processor is the limit on our
 * small servers. Pictures and fonts are not here: they are compressed already.
 *
 * Only gzip: browsers ask for Brotli only over HTTPS, and our load balancer uses HTTP.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { createHash } = require('crypto');

const TEXT_FILES = new Set(['.css', '.js', '.svg']);

/** The same times as in app.js for the normal files (test/compressed-files.test.js compares them). */
function keepTime(address) {
  return address.startsWith('/vendor/') ? 'public, max-age=2592000, immutable' : 'public, max-age=0';
}

function compressAll(folder) {
  const files = new Map(); // the address, such as /css/app.css -> the compressed file
  for (const name of fs.readdirSync(folder, { recursive: true })) {
    const type = path.extname(name);
    if (!TEXT_FILES.has(type)) continue;
    const address = `/${name.replaceAll('\\', '/')}`; // Windows writes css\app.css
    const body = zlib.gzipSync(fs.readFileSync(path.join(folder, name)));
    // The ETag tells the browser whether its copy is still right. It comes from the
    // content and not from the date of the file, so our servers all give the same one.
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
    files.set(address, { type, body, etag });
  }
  return files;
}

function compressedFiles(folder) {
  const files = compressAll(folder);

  return (req, res, next) => {
    const file = files.get(req.path); // without the part after the ?
    if (!file || !['GET', 'HEAD'].includes(req.method)) return next();

    // There are two copies at one address. This keeps a browser or a proxy (a
    // server in between) from using the wrong one. The normal copy needs it too.
    res.vary('Accept-Encoding');
    if (!req.acceptsEncodings('gzip')) return next(); // express.static sends the normal copy

    res.set({
      'Content-Encoding': 'gzip',
      'Cache-Control': keepTime(req.path),
      ETag: file.etag,
    });
    // send() also answers HEAD, and 304 (not changed) when the browser has this ETag.
    res.type(file.type).send(file.body);
  };
}

module.exports = { compressedFiles };
