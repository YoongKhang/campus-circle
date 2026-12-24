'use strict';

/**
 * Database access for the users table. Every value goes through a `?`
 * placeholder, so user input can never change the SQL itself.
 */
const db = require('../db');
const storage = require('../storage');

/**
 * The logged-in user. Leaves out password_hash because pages never need it.
 *
 * The number of unread notifications is for the navigation. It is part of this
 * query so that showing it on every page costs no extra trip to MySQL.
 */
async function findById(userId) {
  const rows = await db.query(
    `SELECT u.user_id, u.username, u.email, u.role,
       (SELECT COUNT(*) FROM notifications n
        WHERE n.user_id = u.user_id AND n.is_read = 0) AS unread_count
     FROM users u
     WHERE u.user_id = ?`,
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

/** What a profile page shows about a person, as `readerId` sees it, or null. */
async function findProfile(username, readerId) {
  const rows = await db.query(
    `SELECT u.user_id, u.username, u.bio, u.avatar_key,
       (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.user_id) AS follower_count,
       (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.user_id) AS following_count,
       EXISTS (SELECT 1 FROM follows mine
               WHERE mine.follower_id = ? AND mine.following_id = u.user_id) AS followed_by_me
     FROM users u
     WHERE u.username = ?`,
    [readerId, username]
  );
  return rows[0] || null;
}

/** Saves a person's bio. An empty bio is stored as NULL, meaning "none". */
async function updateBio(userId, bio) {
  await db.query('UPDATE users SET bio = ? WHERE user_id = ?', [bio || null, userId]);
}

/**
 * Saves a new avatar. Throws a StorageError if S3 does not take it, and the old
 * avatar stays. Like a post's image, it is not sent inside a transaction.
 */
async function setAvatar(userId, image) {
  const key = storage.newKey(`avatars/${userId}`, image);
  try {
    await storage.upload(key, image);
    await replaceAvatar(userId, key);
  } catch (err) {
    await storage.remove(key);
    throw err;
  }
}

async function removeAvatar(userId) {
  await replaceAvatar(userId, null);
}

/**
 * Saves the new name (or NULL for none), then deletes the old image from S3.
 * FOR UPDATE makes a second change at the same moment wait for the first, so that
 * each old image is found and deleted once.
 */
async function replaceAvatar(userId, newKey) {
  const oldKey = await db.transaction(async (query) => {
    const rows = await query('SELECT avatar_key FROM users WHERE user_id = ? FOR UPDATE', [userId]);
    await query('UPDATE users SET avatar_key = ? WHERE user_id = ?', [newKey, userId]);
    return rows[0]?.avatar_key;
  });
  if (oldKey) await storage.remove(oldKey);
}

const PEOPLE_SHOWN = 20;

/**
 * Builds the pattern for a LIKE search: names that start with this text.
 *
 * LIKE reads _ as "any one character" and % as "any text", but usernames can
 * contain _. A \ in front makes them normal characters, so "a_" does not find "ab".
 */
function startsWith(search) {
  return search.replace(/[\\%_]/g, '\\$&') + '%';
}

/**
 * Finds people for the People page, leaving out the reader: usernames that start
 * with `search`, or the newest accounts if it is empty. Asks for one more than
 * the page shows, which tells us whether there are more.
 */
async function findPeople(readerId, search) {
  const rows = search
    ? await db.query(
        `SELECT u.username, u.bio, u.avatar_key,
           EXISTS (SELECT 1 FROM follows mine
                   WHERE mine.follower_id = ? AND mine.following_id = u.user_id) AS followed_by_me
         FROM users u
         WHERE u.user_id <> ? AND u.username LIKE ?
         ORDER BY u.username
         LIMIT ?`,
        [readerId, readerId, startsWith(search), PEOPLE_SHOWN + 1]
      )
    : await db.query(
        `SELECT u.username, u.bio, u.avatar_key,
           EXISTS (SELECT 1 FROM follows mine
                   WHERE mine.follower_id = ? AND mine.following_id = u.user_id) AS followed_by_me
         FROM users u
         WHERE u.user_id <> ?
         ORDER BY u.user_id DESC
         LIMIT ?`,
        [readerId, readerId, PEOPLE_SHOWN + 1]
      );
  return { people: rows.slice(0, PEOPLE_SHOWN), hasMore: rows.length > PEOPLE_SHOWN };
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

module.exports = {
  findById,
  findByLogin,
  create,
  takenField,
  findProfile,
  updateBio,
  setAvatar,
  removeAvatar,
  findPeople,
  startsWith,
};
