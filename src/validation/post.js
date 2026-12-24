'use strict';

/**
 * Checks the text of posts, comments and bios, and row numbers in addresses.
 * Like validateSignup, the form checks return the cleaned values and a message
 * for each field that needs fixing.
 */
const { text } = require('./signup');

const MAX_POST_LENGTH = 1000; // the size of posts.content
const MAX_COMMENT_LENGTH = 500; // the size of comments.content
const MAX_BIO_LENGTH = 280; // the size of users.bio

/** The rule that they share. `kind` is "post", "comment" or "bio". */
function checkText(value, kind, maxLength, { mayBeEmpty = false } = {}) {
  // Browsers send each line break as two characters (\r\n). Keep one, so that a
  // line break counts as one character.
  const cleaned = text(value).replace(/\r\n/g, '\n').trim();

  // Count characters the way MySQL does. cleaned.length would count an emoji as two.
  const length = [...cleaned].length;
  let error = null;
  if (length === 0 && !mayBeEmpty) {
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

/** A bio may be empty, which removes it. */
function validateBio(body = {}) {
  const { cleaned, error } = checkText(body.bio, 'bio', MAX_BIO_LENGTH, { mayBeEmpty: true });
  return { values: { bio: cleaned }, errors: error ? { bio: error } : {} };
}

/**
 * Reads the number of a post or a notification from an address or a hidden field.
 * Anyone can change those, so anything except a positive whole number gives null.
 */
function readId(value) {
  const id = /^\d+$/.test(text(value)) ? Number(value) : 0;
  return id > 0 && Number.isSafeInteger(id) ? id : null;
}

module.exports = { validatePost, validateComment, validateBio, readId };
