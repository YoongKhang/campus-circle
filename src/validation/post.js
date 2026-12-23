'use strict';

/**
 * Checks the text of a post. Like validateSignup, it returns the cleaned values
 * and a message for each field that needs fixing.
 */
const { text } = require('./signup');

const MAX_POST_LENGTH = 1000; // the size of posts.content

function validatePost(body = {}) {
  // Browsers send each line break as two characters (\r\n). Keep one, so that a
  // line break counts as one character.
  const postText = text(body.postText).replace(/\r\n/g, '\n').trim();
  const errors = {};

  // Count characters the way MySQL does. postText.length would count an emoji as two.
  const length = [...postText].length;
  if (length === 0) {
    errors.postText = 'Write something before you post.';
  } else if (length > MAX_POST_LENGTH) {
    errors.postText = `Your post has ${length} characters. Shorten it to ${MAX_POST_LENGTH} or fewer.`;
  }

  return { values: { postText }, errors };
}

module.exports = { validatePost };
