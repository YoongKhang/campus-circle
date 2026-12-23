'use strict';

const express = require('express');
const posts = require('../models/posts');
const { validatePost, readPostId } = require('../validation/post');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Visitors see the welcome page; logged-in users go straight to their feed.
router.get('/', (req, res) => {
  if (req.user) return res.redirect('/feed');
  res.render('home', { title: 'Welcome' });
});

async function showFeed(req, res, { before = null, after = null, values = {}, errors = {} } = {}) {
  const { posts: feed, hasNewer, hasOlder } = await posts.findFeed(req.user.user_id, { before, after });
  const isFirstPage = !before && !after;

  // Nothing beyond this bookmark, for example because those posts were deleted.
  if (!isFirstPage && feed.length === 0) return res.redirect('/feed');

  // The address of this page, so that a Like button can come back to it.
  let returnTo = '/feed';
  if (before) returnTo = `/feed?before=${before}`;
  else if (after) returnTo = `/feed?after=${after}`;

  const failed = Object.keys(errors).length > 0;
  res.status(failed ? 422 : 200).render('feed', {
    title: 'Feed',
    feed,
    hasNewer,
    hasOlder,
    isFirstPage,
    returnTo,
    values,
    errors,
  });
}

// ?before= and ?after= are page bookmarks. A bookmark that is not a post number
// counts as no bookmark, which shows the first page.
router.get('/feed', requireLogin, (req, res) =>
  showFeed(req, res, {
    before: readPostId(req.query.before),
    after: readPostId(req.query.after),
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
