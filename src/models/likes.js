'use strict';

/**
 * Database access for the likes table. Its key is the pair (user_id, post_id),
 * so MySQL itself refuses a second like by the same person on the same post.
 */
const db = require('../db');

async function add(userId, postId) {
  try {
    await db.queryWithRetry('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', [userId, postId]);
  } catch (err) {
    // Already liked, for example by the first half of a double-click. That is
    // what the user asked for, so it is not an error.
    if (err.code !== 'ER_DUP_ENTRY') throw err;
  }
}

/** Removes the like. If there is none, nothing happens. */
async function remove(userId, postId) {
  await db.queryWithRetry('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [userId, postId]);
}

module.exports = { add, remove };
