'use strict';

/**
 * Database access for the follows table. Its key is the pair (follower_id,
 * following_id), so MySQL itself refuses a second follow of the same person.
 * MySQL does not stop people following themselves: the route checks that.
 */
const db = require('../db');

async function add(followerId, followingId) {
  try {
    await db.queryWithRetry('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)', [
      followerId,
      followingId,
    ]);
  } catch (err) {
    // Already following, for example after a double-click. Not an error.
    if (err.code !== 'ER_DUP_ENTRY') throw err;
  }
}

/** Stops following. If they were not following, nothing happens. */
async function remove(followerId, followingId) {
  await db.queryWithRetry('DELETE FROM follows WHERE follower_id = ? AND following_id = ?', [
    followerId,
    followingId,
  ]);
}

module.exports = { add, remove };
