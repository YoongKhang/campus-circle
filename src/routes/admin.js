'use strict';

/** The Admin page: flagged posts, and "Keep post", which clears the flag. */
const express = require('express');
const posts = require('../models/posts');
const { readId } = require('../validation/post');
const { pageAddress, safeReturnTo } = require('../return-to');
const { addImageLinks } = require('../image-links');
const { requireAdmin } = require('../middleware/auth');
const { logAction } = require('../log');

const router = express.Router();

router.get('/admin', requireAdmin, async (req, res) => {
  const before = readId(req.query.before);
  const after = readId(req.query.after);
  const page = await posts.findFlagged(req.user.user_id, { before, after });

  // Nothing beyond this bookmark, for example after the last post on page 2 was
  // kept or deleted.
  if ((before || after) && page.items.length === 0) return res.redirect('/admin');

  await addImageLinks(page.items);
  res.render('admin', { title: 'Admin', page, returnTo: pageAddress('/admin', { before, after }) });
});

// Keeping a post that is gone or already kept changes nothing, so it is no error.
router.post('/admin/posts/:postId/keep', requireAdmin, async (req, res, next) => {
  const postId = readId(req.params.postId);
  if (!postId) return next();

  const kept = await posts.clearFlag(postId);
  if (kept) logAction(req, 'keep-post', { as: 'admin', post: postId });
  // The ending is for public/js/like.js: the next post moves up to where the button
  // was, and a double-click must not keep that one too, without anyone reading it.
  res.redirect(`${safeReturnTo(req.body?.returnTo)}#kept`);
});

module.exports = router;
