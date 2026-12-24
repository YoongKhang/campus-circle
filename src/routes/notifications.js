'use strict';

/**
 * The Notifications page and its "Mark all as read" button. Whose notifications
 * they are always comes from the session, so nobody can see or change another
 * person's.
 */
const express = require('express');
const notifications = require('../models/notifications');
const { readId } = require('../validation/post');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

router.get('/notifications', requireLogin, async (req, res) => {
  const userId = req.user.user_id;
  const before = readId(req.query.before);
  const after = readId(req.query.after);

  // Before the list, not after it: one that arrives between the two is then on
  // the page but not in this number, so "Mark all as read" leaves it unread.
  const newestUnread = await notifications.findNewestUnread(userId);
  const page = await notifications.findPage(userId, { before, after });

  // Nothing beyond this bookmark, for example because those likes were removed.
  if ((before || after) && page.items.length === 0) return res.redirect('/notifications');

  res.render('notifications', { title: 'Notifications', page, newestUnread });
});

// A POST form, because opening a page or following a link must not change data.
router.post('/notifications/read', requireLogin, async (req, res) => {
  const upTo = readId(req.body?.upTo);
  if (upTo) await notifications.markAllRead(req.user.user_id, upTo);
  // The ending is for public/js/like.js. The button is gone when the page comes
  // back, so the second half of a double-click would open a notification.
  res.redirect('/notifications#read');
});

module.exports = router;
