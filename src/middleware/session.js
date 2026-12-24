'use strict';

/**
 * Login sessions, stored in MySQL.
 *
 * The browser keeps only a signed random ID in a cookie. The session itself is
 * a row in the `sessions` table, which every server behind the load balancer
 * can read. A user therefore stays logged in when the next request reaches a
 * different server, or when Auto Scaling removes one.
 */
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const db = require('../db');
const { logError } = require('../log');

const COOKIE_NAME = 'cc.sid';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

const cookieOptions = {
  httpOnly: true, // JavaScript in the page cannot read the cookie
  sameSite: 'lax', // the browser does not send it with forms posted by other websites
  secure: false, // the load balancer is HTTP only; `true` would break every login
};

function createSessionMiddleware(secret) {
  const store = new MySQLStore(
    {
      createDatabaseTable: false, // db/schema.sql creates it
      clearExpired: false, // see startCleanup()
      disableTouch: true, // a login lasts 7 days, so do not write to MySQL on every page
    },
    // Share the app's connections instead of opening a second pool. Going through
    // db.query() also gives session reads the same time limit as all other queries.
    { query: async (sql, params) => [await db.query(sql, params)] }
  );
  startCleanup(store);

  return session({
    name: COOKIE_NAME,
    secret,
    store,
    resave: false, // do not write back a session that has not changed
    saveUninitialized: false, // do not create a row for visitors who never log in
    cookie: { ...cookieOptions, maxAge: SEVEN_DAYS_MS },
  });
}

/**
 * Deletes expired rows every 15 minutes.
 *
 * The store can do this itself, but it does not catch errors, so a database
 * failover would stop the whole app. This version logs the problem and tries
 * again next time.
 */
function startCleanup(store) {
  const timer = setInterval(() => {
    store.clearExpiredSessions().catch((err) => {
      logError('Session clean-up failed, will try again', err);
    });
  }, CLEANUP_INTERVAL_MS);
  timer.unref(); // do not keep the process alive just for this timer
}

// express-session uses callbacks. This turns one into a promise for `await`.
const run = (action) =>
  new Promise((resolve, reject) => action((err) => (err ? reject(err) : resolve())));

/**
 * Logs a user in. A new session ID is created first, so an ID that an attacker
 * planted before the login is useless afterwards (session fixation).
 */
async function startSession(req, userId) {
  await run((done) => req.session.regenerate(done));
  req.session.userId = userId;
  // Save before redirecting: the next request may reach the other server.
  await run((done) => req.session.save(done));
}

/** Logs the user out: deletes the row in MySQL and the cookie in the browser. */
async function endSession(req, res) {
  await run((done) => req.session.destroy(done));
  res.clearCookie(COOKIE_NAME, cookieOptions);
}

module.exports = { createSessionMiddleware, startSession, endSession };
