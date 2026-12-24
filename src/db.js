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

const RDS_CA_BUNDLE = path.join(__dirname, '..', 'certs', 'rds-global-bundle.pem');

let pool = null;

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

function initPool(dbConfig) {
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
    connection.query("SET time_zone = '+00:00'", (err) => {
      // Log it and carry on: without this function, a failure would stop the app.
      if (err) console.error('Could not set a database connection to UTC:', err.code || err.message);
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
  const [rows] = await getPool().query(sql, params);
  return rows;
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
  const connection = await getPool().getConnection();
  const query = async (sql, params = []) => {
    const [rows] = await connection.query(sql, params);
    return rows;
  };

  try {
    await connection.beginTransaction();
    const result = await work(query);
    await connection.commit();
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
    await connection.rollback();
  } catch {
    // The connection is probably broken, and its transaction may still be open.
    // Throw it away, so the next request cannot get it. The pool opens a new one.
    connection.destroy();
    return;
  }
  connection.release();
}

async function closePool() {
  if (pool) await pool.end();
  pool = null;
}

module.exports = { initPool, getPool, query, transaction, closePool, connectionOptions };
