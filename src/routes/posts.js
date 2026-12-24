'use strict';

/** One post: its own page, its comments, and liking it. */
const express = require('express');
const posts = require('../models/posts');
const comments = require('../models/comments');
const likes = require('../models/likes');
const { validateComment, readId } = require('../validation/post');
const { safeReturnTo } = require('../return-to');
const { addImageLinks } = require('../image-links');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Runs before every route below. It finds the post, or leaves this file, and
// Express then reaches the "Not found" page in app.js.
router.use('/posts/:postId', requireLogin, async (req, res, next) => {
  const postId = readId(req.params.postId);
  req.post = postId ? await posts.findById(postId, req.user.user_id) : null;
  next(req.post ? undefined : 'router');
});

async function showPost(req, res, { values = {}, errors = {} } = {}) {
  const postComments = await comments.findByPost(req.post.post_id);
  await addImageLinks([req.post, ...postComments]);
  const failed = Object.keys(errors).length > 0;
  res.status(failed ? 422 : 200).render('post', {
    title: 'Post',
    post: req.post,
    comments: postComments,
    values,
    errors,
  });
}

router.get('/posts/:postId', (req, res) => showPost(req, res));

router.post('/posts/:postId/comments', async (req, res) => {
  const { values, errors } = validateComment(req.body);
  // Show the post again with the message, and with their text still in the box.
  if (Object.keys(errors).length > 0) return showPost(req, res, { values, errors });

  const postId = req.post.post_id;
  const commentId = await comments.create({
    postId,
    userId: req.user.user_id,
    content: values.commentText,
  });
  // The part after # makes the browser scroll to the new comment.
  res.redirect(`/posts/${postId}#comment-${commentId}`);
});

// Like and Unlike are two addresses, not one that switches. A request that
// arrives twice then gives the same result as one.
router.post('/posts/:postId/like', async (req, res) => {
  await likes.add(req.user.user_id, req.post.post_id);
  returnToPost(req, res);
});

router.post('/posts/:postId/unlike', async (req, res) => {
  await likes.remove(req.user.user_id, req.post.post_id);
  returnToPost(req, res);
});

/** Goes back to the page the Like button was on, scrolled to the same post. */
function returnToPost(req, res) {
  res.redirect(`${safeReturnTo(req.body?.returnTo)}#post-${req.post.post_id}`);
}

// Someone deleted the post after we found it above, so MySQL refuses a like or a
// comment that points to it. Show "Not found", as for any other missing post.
router.use((err, req, res, next) => {
  next(err.code === 'ER_NO_REFERENCED_ROW_2' ? 'router' : err);
});

module.exports = router;
