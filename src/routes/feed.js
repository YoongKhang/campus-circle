'use strict';

const express = require('express');
const posts = require('../models/posts');
const { validatePost, readId } = require('../validation/post');
const { pageAddress } = require('../return-to');
const { addImageLinks } = require('../image-links');
const { StorageError } = require('../storage');
const { requireLogin } = require('../middleware/auth');
const { readImageForm } = require('../middleware/upload');

const router = express.Router();

// Visitors see the welcome page; logged-in users go straight to their feed.
router.get('/', (req, res) => {
  if (req.user) return res.redirect('/feed');
  res.render('home', { title: 'Welcome' });
});

async function showFeed(
  req,
  res,
  { before = null, after = null, values = {}, errors = {}, errorStatus = 422 } = {}
) {
  const page = await posts.findFeed(req.user.user_id, { before, after });
  const isFirstPage = !before && !after;

  // Nothing beyond this bookmark, for example because those posts were deleted.
  if (!isFirstPage && page.items.length === 0) return res.redirect('/feed');

  await addImageLinks(page.items);
  const failed = Object.keys(errors).length > 0;
  res.status(failed ? errorStatus : 200).render('feed', {
    title: 'Feed',
    page,
    isFirstPage,
    returnTo: pageAddress('/feed', { before, after }), // so that Like can come back here
    values,
    errors,
    // A browser does not keep the chosen file when we show the form again.
    chooseAgain: failed && Boolean(req.image),
  });
}

// ?before= and ?after= are page bookmarks. A bookmark that is not a post number
// counts as no bookmark, which shows the first page.
router.get('/feed', requireLogin, (req, res) =>
  showFeed(req, res, {
    before: readId(req.query.before),
    after: readId(req.query.after),
  })
);

router.post('/posts', requireLogin, readImageForm, async (req, res) => {
  const { values, errors } = validatePost(req.body);
  if (req.imageError) errors.image = req.imageError;
  // Show the feed again with the message, and with their text still in the box.
  if (Object.keys(errors).length > 0) return showFeed(req, res, { values, errors });

  try {
    await posts.create({ userId: req.user.user_id, content: values.postText, image: req.image });
  } catch (err) {
    if (!(err instanceof StorageError)) throw err;
    errors.image = 'Your image could not be saved, so nothing was posted. Try again, or post without it.';
    return showFeed(req, res, { values, errors, errorStatus: 503 });
  }
  // Redirect instead of showing a page here, so refreshing does not post twice. The
  // ending is for public/js/like.js: the second half of a double-click must not press
  // "Post" on the new page, which would complain that the box is empty.
  res.redirect('/feed#posted');
});

module.exports = router;
