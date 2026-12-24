'use strict';

/**
 * Database access for the posts table. Pages of posts use post_id as their
 * bookmark (see page.js). It only ever goes up, so sorting by it gives the newest
 * posts first.
 */
const db = require('../db');
const storage = require('../storage');
const { logError } = require('../log');
const { readPage } = require('./page');
const { findRestrictedWords } = require('../restricted-words');

// The columns every page shows for a post, written once and reused below.
// This is fixed text and must NEVER contain user input. User input goes only
// through the ? placeholders.
// The counts are part of the same query, so a page of 20 posts still takes one
// trip to MySQL. The first ? is the reader, for "have I liked this post?".
const POST_COLUMNS = `
    p.post_id, p.user_id, p.content, p.image_key, p.is_flagged, p.created_at,
    u.username, u.avatar_key,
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
 *
 * With an image, throws a StorageError if S3 does not take it. Nothing is posted then.
 */
async function create({ userId, content, image }) {
  const isFlagged = findRestrictedWords(content).length > 0;
  const result = await db.query(
    'INSERT INTO posts (user_id, content, is_flagged) VALUES (?, ?, ?)',
    [userId, content, isFlagged]
  );
  if (image) await addImage(result.insertId, image);
  return result.insertId;
}

/**
 * Sends the image to S3 and then saves its name in the post. The post comes first,
 * because its number is part of the image's name.
 *
 * Sending can take many seconds, so this is not one transaction: that would keep a
 * database connection busy all the time, and the pool has only 10. Instead, if a
 * step fails, we undo the steps before it ourselves.
 */
async function addImage(postId, image) {
  const key = storage.newKey(`posts/${postId}`, image);
  try {
    await storage.upload(key, image);
    const result = await db.query('UPDATE posts SET image_key = ? WHERE post_id = ?', [key, postId]);
    // Someone deleted the post while its image was on the way.
    if (result.affectedRows === 0) await storage.remove(key);
  } catch (err) {
    // The image too: S3 may have saved it although its answer never reached us.
    await Promise.all([storage.remove(key), undoCreate(postId)]);
    throw err;
  }
}

async function undoCreate(postId) {
  try {
    await db.query('DELETE FROM posts WHERE post_id = ?', [postId]);
  } catch (err) {
    // Only log it, so that the user still gets the message about the first problem.
    logError('Could not remove a post after its image failed', err, { post: postId });
  }
}

/**
 * Deletes a post. MySQL deletes its comments, likes and notifications with it
 * (ON DELETE CASCADE), but the image is in S3, so we delete that ourselves.
 *
 * FOR UPDATE keeps other changes to this post waiting until the end. So an image
 * that is being added at this moment is either found here, or addImage() above
 * notices that the post is gone. The transaction also gives a second try after a
 * deadlock, because people may be liking the post at the same moment.
 *
 * Returns false if the post was already gone.
 */
async function remove(postId) {
  const post = await db.transaction(async (query) => {
    const rows = await query('SELECT image_key FROM posts WHERE post_id = ? FOR UPDATE', [postId]);
    await query('DELETE FROM posts WHERE post_id = ?', [postId]);
    return rows[0];
  });
  // Only now: the database connection is free again while we wait for S3.
  if (post?.image_key) await storage.remove(post.image_key);
  return Boolean(post);
}

/** "Keep post": an admin has read it and it may stay. Returns false if it had no flag. */
async function clearFlag(postId) {
  const result = await db.query(
    'UPDATE posts SET is_flagged = 0 WHERE post_id = ? AND is_flagged = 1',
    [postId]
  );
  return result.affectedRows > 0;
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
