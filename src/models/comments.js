'use strict';

/** Database access for the comments table. */
const db = require('../db');
const notifications = require('./notifications');

/**
 * Adds a comment and returns its comment_id. MySQL fills in created_at. The
 * comment and its notification are one transaction: both are saved, or neither.
 */
async function create({ postId, userId, content }) {
  return db.transaction(async (query) => {
    const result = await query(
      'INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)',
      [postId, userId, content]
    );
    await notifications.addForPost(query, 'comment', userId, postId);
    return result.insertId;
  });
}

/** All comments on one post, oldest first, so they read like a conversation. */
async function findByPost(postId) {
  return db.query(
    `SELECT c.comment_id, c.user_id, c.content, c.created_at, u.username, u.avatar_key
     FROM comments c
     JOIN users u ON u.user_id = c.user_id
     WHERE c.post_id = ?
     ORDER BY c.comment_id`,
    [postId]
  );
}

/** One comment, or null if it does not exist or belongs to a different post. */
async function findOnPost(commentId, postId) {
  const rows = await db.query(
    `SELECT c.comment_id, c.user_id, c.content, c.created_at, u.username, u.avatar_key
     FROM comments c
     JOIN users u ON u.user_id = c.user_id
     WHERE c.comment_id = ? AND c.post_id = ?`,
    [commentId, postId]
  );
  return rows[0] || null;
}

/**
 * Deletes a comment. Its notification stays: it does not show the comment's text,
 * and its link to the post still works. Returns false if the comment was already gone.
 */
async function remove(commentId) {
  const result = await db.query('DELETE FROM comments WHERE comment_id = ?', [commentId]);
  return result.affectedRows > 0;
}

module.exports = { create, findByPost, findOnPost, remove };
