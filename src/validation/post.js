'use strict';

/**
 * Checks the text of posts and comments, and post numbers in addresses. Like
 * validateSignup, the form checks return the cleaned values and a message for
 * each field that needs fixing.
 */
const { text } = require('./signup');

const MAX_POST_LENGTH = 1000; // the size of posts.content
const MAX_COMMENT_LENGTH = 500; // the size of comments.content

/** The rule that posts and comments share. `kind` is "post" or "comment". */
function checkText(value, kind, maxLength) {
  // Browsers send each line break as two characters (\r\n). Keep one, so that a
  // line break counts as one character.
  const cleaned = text(value).replace(/\r\n/g, '\n').trim();

  // Count characters the way MySQL does. cleaned.length would count an emoji as two.
  const length = [...cleaned].length;
  let error = null;
  if (length === 0) {
    error = `Write something before you ${kind}.`;
  } else if (length > maxLength) {
    error = `Your ${kind} has ${length} characters. Shorten it to ${maxLength} or fewer.`;
  }
  return { cleaned, error };
}

function validatePost(body = {}) {
  const { cleaned, error } = checkText(body.postText, 'post', MAX_POST_LENGTH);
  return { values: { postText: cleaned }, errors: error ? { postText: error } : {} };
}

function validateComment(body = {}) {
  const { cleaned, error } = checkText(body.commentText, 'comment', MAX_COMMENT_LENGTH);
  return { values: { commentText: cleaned }, errors: error ? { commentText: error } : {} };
}

/**
 * Reads a post number from an address. Anyone can edit an address, so anything
 * except a positive whole number gives null.
 */
function readPostId(value) {
  const postId = /^\d+$/.test(text(value)) ? Number(value) : 0;
  return postId > 0 && Number.isSafeInteger(postId) ? postId : null;
}

module.exports = { validatePost, validateComment, readPostId };
