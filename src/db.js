'use strict';

/**
 * MySQL connection pool (works with local MySQL 8 and Amazon RDS for MySQL).
 *
 * Always pass user input as parameters (the `?` placeholders) and never build
 * SQL by joining strings. mysql2 escapes parameters, which blocks SQL injection.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { logError } = require('./log');

const RDS_CA_BUNDLE = path.join(__dirname, '..', 'certs', 'rds-global-bundle.pem');

// The longest the app waits for MySQL, in milliseconds. Without it, a database that is
// connected but silent would keep every visitor waiting until the load balancer gives up.
const TIME_LIMIT_MS = 10 * 1000;

let pool = null;
let timeLimit = TIME_LIMIT_MS;

function sslOptions(enabled) {
  if (!enabled) return undefined;
  // Verify the RDS server certificate against Amazon's published CA bundle.
  return { ca: fs.readFileSync(RDS_CA_BUNDLE), rejectUnauthorized: true };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function connectionOptions(dbConfig, { withDatabase = true } = {}) {
  return {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: withDatabase ? dbConfig.database : undefined,
    ssl: sslOptions(dbConfig.ssl),
    // MySQL 8.4 logs users in with caching_sha2_password. Without TLS the
    // client must fetch the server's RSA public key, which mysql2 refuses by
    // default because someone on the network could swap the key. That risk
    // does not exist for a database on this same computer, so allow it only
    // for a local database without TLS. RDS always uses TLS, so it never needs this.
    allowPublicKeyRetrieval: !dbConfig.ssl && LOCAL_HOSTS.has(String(dbConfig.host).toLowerCase()),
    charset: 'utf8mb4',
    timezone: 'Z', // store and read DATETIME values as UTC
  };
}

function initPool(dbConfig, { limit = TIME_LIMIT_MS } = {}) {
  timeLimit = limit;
  pool = mysql.createPool({
    ...connectionOptions(dbConfig),
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
  });

  // Make CURRENT_TIMESTAMP save UTC (Coordinated Universal Time) on any computer.
  // RDS already runs in UTC, but MySQL on a laptop follows the laptop's clock.
  // mysql2 sends a connection's queries in order, so this always runs before the
  // query the connection was opened for.
  pool.on('connection', (connection) => {
    // A connection can break while nobody uses it, for example when MySQL restarts. The
    // pool then removes it and later opens a new one, so there is nothing to do here.
    // But the pool listens only for the first error of a connection, and Node.js treats
    // an error that nobody listens for as a crash.
    connection.on('error', () => {});

    connection.query("SET time_zone = '+00:00'", (err) => {
      // Log it and carry on: without this function, a failure would stop the app.
      if (err) logError('Could not set a database connection to UTC', err);
    });
  });
  return pool;
}

function getPool() {
  if (!pool) throw new Error('Database pool not initialised; call initPool() first');
  return pool;
}

/** Runs a parameterised query and returns the rows (or the result for writes). */
async function query(sql, params = []) {
  const connection = await getConnection();
  try {
    const [rows] = await withinLimit(connection, () => connection.query(sql, params));
    return rows;
  } finally {
    connection.release(); // does nothing if the connection was closed
  }
}

// Two codes, so that the log shows which of the two it was.
const silent = () =>
  Object.assign(new Error('MySQL did not answer in time'), { code: 'DATABASE_SILENT' });
const noneFree = () =>
  Object.assign(new Error('No connection was free in time'), { code: 'NO_FREE_CONNECTION' });

/**
 * Runs one step on a connection. If MySQL does not finish it in time, this closes the
 * connection, and the step fails.
 *
 * Closing is important. MySQL may still be busy with the old query, and the next
 * query on the same connection would wait for it. We close the network socket itself,
 * because connection.destroy() first says goodbye and waits for an answer.
 *
 * Nothing here tries again: MySQL may have saved a change although its answer never
 * reached us, and a second try could save it twice.
 */
async function withinLimit(connection, step) {
  const { stream } = connection.connection;
  const timer = setTimeout(() => stream.destroy(silent()), timeLimit);
  try {
    return await step();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Takes a connection from the pool. If all 10 are busy, it waits, but not for ever.
 * That happens when MySQL is silent, and also when far too many people use the app at once.
 */
async function getConnection() {
  const waiting = getPool().getConnection();
  let timer;
  const tooLong = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(noneFree()), timeLimit);
  });
  try {
    return await Promise.race([waiting, tooLong]);
  } catch (err) {
    // If our turn still comes, give the connection to the next request.
    waiting.then((connection) => connection.release(), () => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs several queries as one transaction: either all of them are saved, or none.
 *
 *   await db.transaction(async (query) => {
 *     await query('INSERT ...', [...]);
 *     await query('INSERT ...', [...]);
 *   });
 *
 * Inside, use only the `query` that is passed in. A transaction belongs to one
 * connection, and db.query() could take a different one from the pool.
 *
 * If MySQL reports a deadlock, everything runs once more. That happens when, for
 * example, a like and an unlike of the same post arrive at one moment and each
 * waits for the other. MySQL has then undone all of it, so starting again is safe.
 */
async function transaction(work) {
  try {
    return await runTransaction(work);
  } catch (err) {
    if (err.code !== 'ER_LOCK_DEADLOCK') throw err;
    return runTransaction(work);
  }
}

async function runTransaction(work) {
  const connection = await getConnection();
  const query = async (sql, params = []) => {
    const [rows] = await withinLimit(connection, () => connection.query(sql, params));
    return rows;
  };

  try {
    await withinLimit(connection, () => connection.beginTransaction());
    const result = await work(query);
    await withinLimit(connection, () => connection.commit());
    connection.release();
    return result;
  } catch (err) {
    await undo(connection);
    throw err;
  }
}

/**
 * Undoes a failed transaction and gives the connection back to the pool. The pool
 * has only 10, so keeping one after each error would soon stop the whole app.
 */
async function undo(connection) {
  try {
    await withinLimit(connection, () => connection.rollback());
  } catch {
    // The connection is probably broken, and its transaction may still be open.
    // Throw it away, so the next request cannot get it. The pool opens a new one.
    connection.destroy();
    return;
  }
  connection.release();
}

async function closePool() {
  // It fails if a connection is already broken, but then there is nothing left to close.
  if (pool) await pool.end().catch(() => {});
  pool = null;
}

module.exports = { initPool, getPool, query, transaction, closePool, connectionOptions };
