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

// Both read posts written by me or by someone I follow. They differ only in the
// direction: down from the bookmark, or up from it.
const OLDER_POSTS = `
  SELECT p.post_id, p.content, p.created_at, u.username
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE (p.user_id = ?
         OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))
    AND p.post_id < ?
  ORDER BY p.post_id DESC
  LIMIT ?`;

const NEWER_POSTS = `
  SELECT p.post_id, p.content, p.created_at, u.username
  FROM posts p
  JOIN users u ON u.user_id = p.user_id
  WHERE (p.user_id = ?
         OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))
    AND p.post_id > ?
  ORDER BY p.post_id ASC
  LIMIT ?`;

/** Adds a post and returns its post_id. MySQL fills in created_at. */
async function create({ userId, content }) {
  const result = await db.query('INSERT INTO posts (user_id, content) VALUES (?, ?)', [
    userId,
    content,
  ]);
  return result.insertId;
}

/**
 * Reads one page of a user's feed, newest first.
 *
 * Pass `before` for posts older than that post_id, `after` for newer ones, or
 * neither for the first page. Each query asks for one post more than a page
 * holds. The extra one is not shown: it only tells us whether another page exists.
 */
async function findFeed(userId, { before = null, after = null } = {}) {
  if (after && !before) {
    const rows = await db.query(NEWER_POSTS, [userId, userId, after, PAGE_SIZE + 1]);
    return {
      // The query reads upwards from the bookmark, so turn the page the right way round.
      posts: rows.slice(0, PAGE_SIZE).reverse(),
      hasNewer: rows.length > PAGE_SIZE,
      hasOlder: true, // the page we came from
    };
  }

  const rows = await db.query(OLDER_POSTS, [userId, userId, before || FROM_THE_TOP, PAGE_SIZE + 1]);
  return {
    posts: rows.slice(0, PAGE_SIZE),
    hasNewer: before !== null, // the page we came from
    hasOlder: rows.length > PAGE_SIZE,
  };
}

module.exports = { create, findFeed };
