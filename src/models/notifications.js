'use strict';

/**
 * Database access for the notifications table: user_id receives one, actor_id is
 * the person who did something.
 *
 * The functions that add or remove one are given `query` by db.transaction(), so
 * the notification is saved together with the like, comment or follow it is about.
 */
const db = require('../db');
const { readPage } = require('./page');

/**
 * Tells the writer of a post that `actorId` liked it or commented on it. The
 * SELECT finds the writer. For my own post it finds nobody, so nothing is added.
 */
async function addForPost(query, type, actorId, postId) {
  await query(
    `INSERT INTO notifications (user_id, actor_id, type, post_id)
     SELECT p.user_id, ?, ?, p.post_id
     FROM posts p
     WHERE p.post_id = ? AND p.user_id <> ?`,
    [actorId, type, postId, actorId]
  );
}

async function removeLike(query, actorId, postId) {
  await query("DELETE FROM notifications WHERE type = 'like' AND actor_id = ? AND post_id = ?", [
    actorId,
    postId,
  ]);
}

async function addFollow(query, followerId, followingId) {
  await query("INSERT INTO notifications (user_id, actor_id, type) VALUES (?, ?, 'follow')", [
    followingId,
    followerId,
  ]);
}

async function removeFollow(query, followerId, followingId) {
  await query("DELETE FROM notifications WHERE type = 'follow' AND actor_id = ? AND user_id = ?", [
    followerId,
    followingId,
  ]);
}

// The index on (user_id, is_read) keeps my unread and my read notifications in
// two separate lists, each already in order. So take one page from each list, and
// then the newest of those. Asking for both at once made MySQL choose a slow way
// for people with thousands of notifications (see the report notes).
const OLDER = `
  SELECT n.notification_id, n.type, n.post_id, n.is_read, n.created_at, a.username AS actor
  FROM (
    (SELECT notification_id FROM notifications
     WHERE user_id = ? AND is_read = 0 AND notification_id < ?
     ORDER BY notification_id DESC LIMIT ?)
    UNION ALL
    (SELECT notification_id FROM notifications
     WHERE user_id = ? AND is_read = 1 AND notification_id < ?
     ORDER BY notification_id DESC LIMIT ?)
    ORDER BY notification_id DESC LIMIT ?
  ) AS newest
  JOIN notifications n ON n.notification_id = newest.notification_id
  JOIN users a ON a.user_id = n.actor_id
  ORDER BY n.notification_id DESC`;

const NEWER = `
  SELECT n.notification_id, n.type, n.post_id, n.is_read, n.created_at, a.username AS actor
  FROM (
    (SELECT notification_id FROM notifications
     WHERE user_id = ? AND is_read = 0 AND notification_id > ?
     ORDER BY notification_id ASC LIMIT ?)
    UNION ALL
    (SELECT notification_id FROM notifications
     WHERE user_id = ? AND is_read = 1 AND notification_id > ?
     ORDER BY notification_id ASC LIMIT ?)
    ORDER BY notification_id ASC LIMIT ?
  ) AS nearest
  JOIN notifications n ON n.notification_id = nearest.notification_id
  JOIN users a ON a.user_id = n.actor_id
  ORDER BY n.notification_id ASC`;

/** One page of `userId`'s notifications, newest first. */
async function findPage(userId, bookmarks) {
  const params = (bookmark, limit) => [userId, bookmark, limit, userId, bookmark, limit, limit];
  return readPage({ older: OLDER, newer: NEWER, params, key: 'notification_id' }, bookmarks);
}

/** The number of `userId`'s newest unread notification, or null if all are read. */
async function findNewestUnread(userId) {
  const rows = await db.query(
    'SELECT MAX(notification_id) AS newest FROM notifications WHERE user_id = ? AND is_read = 0',
    [userId]
  );
  return rows[0].newest;
}

/**
 * Marks `userId`'s notifications as read, up to and including number `upTo`.
 * One that arrived after the page was loaded has a higher number and stays unread.
 */
async function markAllRead(userId, upTo) {
  await db.query(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0 AND notification_id <= ?',
    [userId, upTo]
  );
}

module.exports = {
  addForPost,
  removeLike,
  addFollow,
  removeFollow,
  findPage,
  findNewestUnread,
  markAllRead,
};
