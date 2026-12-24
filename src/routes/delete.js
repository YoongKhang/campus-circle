'use strict';

/**
 * Deleting a post or a comment. Each has one address: opening it (GET) shows "Are
 * you sure?" and changes nothing, and the form on that page (POST) deletes.
 */
const express = require('express');
const posts = require('../models/posts');
const comments = require('../models/comments');
const { canDelete, actingAs } = require('../permissions');
const { readId } = require('../validation/post');
const { safeReturnTo } = require('../return-to');
const { addImageLinks } = require('../image-links');
const { requireLogin } = require('../middleware/auth');
const { logAction } = require('../log');

const router = express.Router();

const POST_ADDRESS = '/posts/:postId/delete';
const COMMENT_ADDRESS = '/posts/:postId/comments/:commentId/delete';

// --- What happens before both GET and POST ------------------------------------

/**
 * Finds the post and checks that this person may delete it. If it is already gone,
 * for example after a double-click, they wanted it gone, so that is not an error.
 */
async function loadPost(req, res, next) {
  const postId = readId(req.params.postId);
  if (!postId) return next('router'); // not a number: "Not found"

  // The Delete link ends in ?returnTo= and the page it was on, so that we can go
  // back there. The post's own page will be gone, so go to the feed instead.
  req.cameFrom = safeReturnTo(req.query.returnTo);
  req.returnTo = req.cameFrom === `/posts/${postId}` ? '/feed' : req.cameFrom;

  req.item = await posts.findById(postId, req.user.user_id);
  if (!req.item) return goBack(req, res);
  if (!canDelete(req.user, req.item)) return refuse(res);
  next();
}

/** The same for a comment. It must belong to the post in the address, and we go back there. */
async function loadComment(req, res, next) {
  const postId = readId(req.params.postId);
  const commentId = readId(req.params.commentId);
  if (!postId || !commentId) return next('router');

  const post = await posts.findById(postId, req.user.user_id);
  req.returnTo = post ? `/posts/${postId}` : '/feed';

  req.item = await comments.findOnPost(commentId, postId);
  if (!req.item) return goBack(req, res);
  if (!canDelete(req.user, req.item)) return refuse(res);
  next();
}

function refuse(res) {
  res.status(403).render('error', {
    title: 'Not allowed',
    message: 'You can delete only your own posts and comments.',
  });
}

// The ending is for public/js/like.js: other posts have moved up to where the
// button was, so the second half of a double-click would open one of them.
function goBack(req, res) {
  res.redirect(`${req.returnTo}#deleted`);
}

// --- The two pages and what they do -------------------------------------------

router.get(POST_ADDRESS, requireLogin, loadPost, async (req, res) => {
  await addImageLinks([req.item]);
  res.render('delete', {
    title: 'Delete post',
    kind: 'post',
    item: req.item,
    cancelTo: `${req.cameFrom}#post-${req.item.post_id}`,
  });
});

router.post(POST_ADDRESS, requireLogin, loadPost, async (req, res) => {
  const { post_id: post } = req.item;
  // False if a second click, or somebody else, was faster.
  const deleted = await posts.remove(post);
  if (deleted) logAction(req, 'delete-post', { as: actingAs(req.user, req.item), post });
  goBack(req, res);
});

router.get(COMMENT_ADDRESS, requireLogin, loadComment, async (req, res) => {
  await addImageLinks([req.item]);
  res.render('delete', {
    title: 'Delete comment',
    kind: 'comment',
    item: req.item,
    cancelTo: `${req.returnTo}#comment-${req.item.comment_id}`,
  });
});

router.post(COMMENT_ADDRESS, requireLogin, loadComment, async (req, res) => {
  const { post_id: post, comment_id: comment } = req.item;
  const deleted = await comments.remove(comment);
  if (deleted) logAction(req, 'delete-comment', { as: actingAs(req.user, req.item), post, comment });
  goBack(req, res);
});

module.exports = router;
