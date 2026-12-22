'use strict';

/**
 * Database access for the users table. Every value goes through a `?`
 * placeholder, so user input can never change the SQL itself.
 */
const db = require('../db');

/** The logged-in user. Leaves out password_hash because pages never need it. */
async function findById(userId) {
  const rows = await db.query(
    'SELECT user_id, username, email, role FROM users WHERE user_id = ?',
    [userId]
  );
  return rows[0] || null;
}

/**
 * Finds the account for a login attempt, by email or by username.
 * Usernames cannot contain "@", so an "@" always means an email address.
 */
async function findByLogin(login) {
  const sql = login.includes('@')
    ? 'SELECT user_id, password_hash FROM users WHERE email = ?'
    : 'SELECT user_id, password_hash FROM users WHERE username = ?';
  const rows = await db.query(sql, [login.toLowerCase()]);
  return rows[0] || null;
}

/** Adds a user and returns the new user_id. */
async function create({ username, email, passwordHash }) {
  const result = await db.query(
    'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
    [username, email, passwordHash]
  );
  return result.insertId;
}

/**
 * If create() failed because the username or email is already used, says which
 * one. Returns null for any other error.
 *
 * The unique keys in MySQL make this decision, not a SELECT beforehand: two
 * people could pass a SELECT at the same moment, but only one INSERT can win.
 */
function takenField(err) {
  if (err.code !== 'ER_DUP_ENTRY') return null;
  // The message ends with the key name: ... for key 'users.uq_users_email'
  return err.sqlMessage.endsWith("uq_users_email'") ? 'email' : 'username';
}

module.exports = { findById, findByLogin, create, takenField };
