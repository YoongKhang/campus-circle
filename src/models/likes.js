'use strict';

/**
 * Database access for the likes table. Its key is the pair (user_id, post_id),
 * so MySQL itself refuses a second like by the same person on the same post.
 */
const db = require('../db');

/**
 * Runs a query, and once more if MySQL reports a deadlock. That happens when
 * likes and unlikes of the same post by the same person arrive at one moment and
 * each waits for the other. MySQL cancels one of them completely, so sending it
 * again is safe.
 */
async function queryWithRetry(sql, params) {
  try {
    return await db.query(sql, params);
  } catch (err) {
    if (err.code !== 'ER_LOCK_DEADLOCK') throw err;
    return db.query(sql, params);
  }
}

async function add(userId, postId) {
  try {
    await queryWithRetry('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', [userId, postId]);
  } catch (err) {
    // Already liked, for example by the first half of a double-click. That is
    // what the user asked for, so it is not an error.
    if (err.code !== 'ER_DUP_ENTRY') throw err;
  }
}

/** Removes the like. If there is none, nothing happens. */
async function remove(userId, postId) {
  await queryWithRetry('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [userId, postId]);
}

module.exports = { add, remove };
