'use strict';

/**
 * Database access for the posts table.
 *
 * The feed is split into pages with a bookmark: the post_id where the last page
 * stopped. "Skip the first 20" would show a post twice whenever someone posts
 * while you are reading, because every older post moves down one place.
 * post_id only ever goes up, so sorting by it gives the newest posts first.
 */
const db = require('../db');

const PAGE_SIZE = 20;
const FROM_THE_TOP = Number.MAX_SAFE_INTEGER; // higher than any post_id, for the first page

// The columns every page shows for a post, written once and reused below.
// This is fixed text and must NEVER contain user input. User input goes only
// through the ? placeholders.
// The counts are part of the same query, so a page of 20 posts still takes one
// trip to MySQL. The first ? is the reader, for "have I liked this post?".
const POST_COLUMNS = `
    p.post_id, p.content, p.created_at, u.username,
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

const ONE_POST = `
  SELECT ${POST_COLUMNS}
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE p.post_id = ?`;

/** Adds a post and returns its post_id. MySQL fills in created_at. */
async function create({ userId, content }) {
  const result = await db.query('INSERT INTO posts (user_id, content) VALUES (?, ?)', [
    userId,
    content,
  ]);
  return result.insertId;
}

/** One post as `readerId` sees it, or null if it does not exist. */
async function findById(postId, readerId) {
  const rows = await db.query(ONE_POST, [readerId, postId]);
  return rows[0] || null;
}

/**
 * Reads one page of posts, newest first, for the feed and for profiles.
 *
 * Pass `before` for posts older than that post_id, `after` for newer ones, or
 * neither for the first page. Each query asks for one post more than a page
 * holds. The extra one is not shown: it only tells us whether another page exists.
 */
async function readPage({ older, newer, params }, { before = null, after = null } = {}) {
  if (after && !before) {
    const rows = await db.query(newer, [...params, after, PAGE_SIZE + 1]);
    return {
      // The query reads upwards from the bookmark, so turn the page the right way round.
      posts: rows.slice(0, PAGE_SIZE).reverse(),
      hasNewer: rows.length > PAGE_SIZE,
      hasOlder: true, // the page we came from
    };
  }

  const rows = await db.query(older, [...params, before || FROM_THE_TOP, PAGE_SIZE + 1]);
  return {
    posts: rows.slice(0, PAGE_SIZE),
    hasNewer: before !== null, // the page we came from
    hasOlder: rows.length > PAGE_SIZE,
  };
}

/** One page of `readerId`'s feed. */
async function findFeed(readerId, bookmarks) {
  const params = [readerId, readerId, readerId];
  return readPage({ older: OLDER_POSTS, newer: NEWER_POSTS, params }, bookmarks);
}

/** One page of the posts that `writerId` wrote, as `readerId` sees them. */
async function findByUser(writerId, readerId, bookmarks) {
  const params = [readerId, writerId];
  return readPage({ older: OLDER_BY_USER, newer: NEWER_BY_USER, params }, bookmarks);
}

module.exports = { create, findById, findFeed, findByUser };
