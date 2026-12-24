'use strict';

/**
 * Writes one log line for each request, when it is over. It also gives the request
 * a short random code. The page for an unexpected error shows that code, so we can
 * find the line that belongs to it.
 */
const { randomBytes } = require('crypto');
const { log } = require('../log');

// Common, although unofficial: the visitor left before the answer was sent.
const VISITOR_GAVE_UP = 499;

// The words in our own addresses. Add the words of a new address here, or the log
// shows * for them (test/request-log.test.js checks this).
const KNOWN_WORDS = new Set([
  '', 'admin', 'avatar', 'bio', 'comments', 'delete', 'feed', 'follow', 'keep', 'like', 'login',
  'logout', 'notifications', 'people', 'posts', 'read', 'remove', 'signup', 'u', 'unfollow', 'unlike',
]);
const BEFORE_A_NUMBER = new Set(['posts', 'comments']);

/**
 * The address without anything private: /u/ben becomes /u/:username. People can type
 * anything in the address bar, so what we do not know becomes *.
 */
function safePath(path) {
  const parts = path.split('/').slice(0, 8); // our longest address has six parts
  return parts
    .map((part, i) => {
      const before = parts[i - 1];
      if (before === 'u') return ':username';
      if (BEFORE_A_NUMBER.has(before) && /^\d{1,10}$/.test(part)) return part;
      return KNOWN_WORDS.has(part) ? part : '*';
    })
    .join('/');
}

function requestLog(req, res, next) {
  const start = performance.now();
  req.code = randomBytes(5).toString('hex');

  // "close" comes once for every request, also when the visitor gives up.
  res.once('close', () => {
    log('request', {
      method: req.method,
      path: safePath(req.path),
      status: res.writableFinished ? res.statusCode : VISITOR_GAVE_UP,
      ms: Math.round(performance.now() - start),
      user: req.user?.user_id,
      code: req.code,
    });
  });
  next();
}

module.exports = { requestLog, safePath, KNOWN_WORDS };
