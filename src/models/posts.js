'use strict';

/**
 * Database access for the posts table. Pages of posts use post_id as their
 * bookmark (see page.js). It only ever goes up, so sorting by it gives the newest
 * posts first.
 */
const db = require('../db');
const { readPage } = require('./page');
const { findRestrictedWords } = require('../restricted-words');

// The columns every page shows for a post, written once and reused below.
// This is fixed text and must NEVER contain user input. User input goes only
// through the ? placeholders.
// The counts are part of the same query, so a page of 20 posts still takes one
// trip to MySQL. The first ? is the reader, for "have I liked this post?".
const POST_COLUMNS = `
    p.post_id, p.user_id, p.content, p.is_flagged, p.created_at, u.username,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.post_id) AS like_count,
    (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.post_id) AS comment_count,
    EXISTS (SELECT 1 FROM likes mine
            WHERE mine.user_id = ? AND mine.post_id = p.post_id) AS liked_by_me`;

// Both read posts written by me or by someone I follow. They differ only in the
// direction: down from the bookmark, or up from it.
const OLDER_POSTS = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE (p.user_id = ?
         OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))
    AND p.post_id < ?
  ORDER BY p.post_id DESC
  LIMIT ?`;

const NEWER_POSTS = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE (p.user_id = ?
         OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))
    AND p.post_id > ?
  ORDER BY p.post_id ASC
  LIMIT ?`;

// One person's posts, for their profile page. These sort by time so that MySQL
// can use the index on (user_id, created_at) and stop after one page. Two posts
// can be saved in the same second, so post_id decides which of them comes first.
// For one person both orders agree, so the bookmark can still be a post_id.
const OLDER_BY_USER = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.user_id = ? AND p.post_id < ?
  ORDER BY p.created_at DESC, p.post_id DESC
  LIMIT ?`;

const NEWER_BY_USER = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.user_id = ? AND p.post_id > ?
  ORDER BY p.created_at ASC, p.post_id ASC
  LIMIT ?`;

// Flagged posts, for the Admin page. No index helps here: MySQL reads posts from
// the bookmark until it has a page of flagged ones. That is quick at our size (see
// the report notes), and only admins open this page.
const OLDER_FLAGGED = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.is_flagged = 1 AND p.post_id < ?
  ORDER BY p.post_id DESC
  LIMIT ?`;

const NEWER_FLAGGED = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.is_flagged = 1 AND p.post_id > ?
  ORDER BY p.post_id ASC
  LIMIT ?`;

const ONE_POST = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.post_id = ?`;

/**
 * Adds a post and returns its post_id. MySQL fills in created_at. A post with a
 * restricted word is saved like any other, but flagged for the admins.
 */
async function create({ userId, content }) {
  const isFlagged = findRestrictedWords(content).length > 0;
  const result = await db.query(
    'INSERT INTO posts (user_id, content, is_flagged) VALUES (?, ?, ?)',
    [userId, content, isFlagged]
  );
  return result.insertId;
}

/**
 * Deletes a post. MySQL deletes its comments, likes and notifications with it
 * (ON DELETE CASCADE). Every deleted post goes through here, so anything else that
 * belongs to a post, such as its image, must be removed here too.
 *
 * It is a transaction only for the second try after a deadlock, because people may
 * be liking or unliking the post at the same moment.
 */
async function remove(postId) {
  await db.transaction((query) => query('DELETE FROM posts WHERE post_id = ?', [postId]));
}

/** "Keep post": an admin has read it and it may stay. */
async function clearFlag(postId) {
  await db.query('UPDATE posts SET is_flagged = 0 WHERE post_id = ?', [postId]);
}

/** One post as `readerId` sees it, or null if it does not exist. */
async function findById(postId, readerId) {
  const rows = await db.query(ONE_POST, [readerId, postId]);
  return rows[0] || null;
}

/** One page of `readerId`'s feed. */
async function findFeed(readerId, bookmarks) {
  const params = (bookmark, limit) => [readerId, readerId, readerId, bookmark, limit];
  return readPage({ older: OLDER_POSTS, newer: NEWER_POSTS, params, key: 'post_id' }, bookmarks);
}

/** One page of the posts that `writerId` wrote, as `readerId` sees them. */
async function findByUser(writerId, readerId, bookmarks) {
  const params = (bookmark, limit) => [readerId, writerId, bookmark, limit];
  return readPage({ older: OLDER_BY_USER, newer: NEWER_BY_USER, params, key: 'post_id' }, bookmarks);
}

/** One page of flagged posts, as the admin `readerId` sees them. */
async function findFlagged(readerId, bookmarks) {
  const params = (bookmark, limit) => [readerId, bookmark, limit];
  return readPage({ older: OLDER_FLAGGED, newer: NEWER_FLAGGED, params, key: 'post_id' }, bookmarks);
}

module.exports = {
  create,
  remove,
  clearFlag,
  findById,
  findFeed,
  findByUser,
  findFlagged,
};
