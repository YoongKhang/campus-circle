'use strict';

/**
 * Database access for the follows table. Its key is the pair (follower_id,
 * following_id), so MySQL itself refuses a second follow of the same person.
 * MySQL does not stop people following themselves: the route checks that.
 *
 * Each change and its notification are one transaction: both are saved, or neither.
 */
const db = require('../db');
const notifications = require('./notifications');

async function add(followerId, followingId) {
  await db.transaction(async (query) => {
    try {
      await query('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)', [
        followerId,
        followingId,
      ]);
    } catch (err) {
      // Already following, for example after a double-click. Not an error, and
      // the first follow has already added the notification.
      if (err.code === 'ER_DUP_ENTRY') return;
      throw err;
    }
    await notifications.addFollow(query, followerId, followingId);
  });
}

/** Stops following and removes the notification. If not following, nothing happens. */
async function remove(followerId, followingId) {
  await db.transaction(async (query) => {
    const result = await query('DELETE FROM follows WHERE follower_id = ? AND following_id = ?', [
      followerId,
      followingId,
    ]);
    if (result.affectedRows > 0) await notifications.removeFollow(query, followerId, followingId);
  });
}

module.exports = { add, remove };
