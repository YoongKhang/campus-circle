'use strict';

const express = require('express');
const posts = require('../models/posts');
const { validatePost } = require('../validation/post');
const { text } = require('../validation/signup');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Visitors see the welcome page; logged-in users go straight to their feed.
router.get('/', (req, res) => {
  if (req.user) return res.redirect('/feed');
  res.render('home', { title: 'Welcome' });
});

/**
 * Reads a page bookmark (?before= or ?after=) from the address. Anyone can edit
 * an address, so anything except a positive whole number counts as no bookmark,
 * which shows the first page.
 */
function readBookmark(value) {
  const postId = /^\d+$/.test(text(value)) ? Number(value) : 0;
  return postId > 0 && Number.isSafeInteger(postId) ? postId : null;
}

async function showFeed(req, res, { before = null, after = null, values = {}, errors = {} } = {}) {
  const { posts: feed, hasNewer, hasOlder } = await posts.findFeed(req.user.user_id, { before, after });
  const isFirstPage = !before && !after;

  // Nothing beyond this bookmark, for example because those posts were deleted.
  if (!isFirstPage && feed.length === 0) return res.redirect('/feed');

  const failed = Object.keys(errors).length > 0;
  res
    .status(failed ? 422 : 200)
    .render('feed', { title: 'Feed', feed, hasNewer, hasOlder, isFirstPage, values, errors });
}

router.get('/feed', requireLogin, (req, res) =>
  showFeed(req, res, {
    before: readBookmark(req.query.before),
    after: readBookmark(req.query.after),
  })
);

router.post('/posts', requireLogin, async (req, res) => {
  const { values, errors } = validatePost(req.body);
  // Show the feed again with the message, and with their text still in the box.
  if (Object.keys(errors).length > 0) return showFeed(req, res, { values, errors });

  await posts.create({ userId: req.user.user_id, content: values.postText });
  // Redirect instead of showing a page here, so refreshing does not post twice.
  res.redirect('/feed');
});

module.exports = router;
