'use strict';

/**
 * Database access for the likes table. Its key is the pair (user_id, post_id),
 * so MySQL itself refuses a second like by the same person on the same post.
 *
 * Each change and its notification are one transaction: both are saved, or neither.
 */
const db = require('../db');
const notifications = require('./notifications');

async function add(userId, postId) {
  await db.transaction(async (query) => {
    try {
      await query('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', [userId, postId]);
    } catch (err) {
      // Already liked, for example by the first half of a double-click. That is
      // what the user asked for, so it is not an error. Stop here, because the
      // first like has already added the notification.
      if (err.code === 'ER_DUP_ENTRY') return;
      throw err;
    }
    await notifications.addForPost(query, 'like', userId, postId);
  });
}

/** Removes the like and its notification. If there is no like, nothing happens. */
async function remove(userId, postId) {
  await db.transaction(async (query) => {
    const result = await query('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [
      userId,
      postId,
    ]);
    if (result.affectedRows > 0) await notifications.removeLike(query, userId, postId);
  });
}

module.exports = { add, remove };
