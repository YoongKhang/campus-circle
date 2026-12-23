'use strict';

/** Database access for the comments table. */
const db = require('../db');

/** Adds a comment and returns its comment_id. MySQL fills in created_at. */
async function create({ postId, userId, content }) {
  const result = await db.query(
    'INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)',
    [postId, userId, content]
  );
  return result.insertId;
}

/** All comments on one post, oldest first, so they read like a conversation. */
async function findByPost(postId) {
  return db.query(
    `SELECT c.comment_id, c.content, c.created_at, u.username
     FROM comments c
     JOIN users u ON u.user_id = c.user_id
     WHERE c.post_id = ?
     ORDER BY c.comment_id`,
    [postId]
  );
}

module.exports = { create, findByPost };
