'use strict';

/**
 * Decides which page to show after Like or Unlike.
 *
 * The form says which page it was on, but anyone can change what a form sends.
 * Redirecting to whatever it says would let a link on our site send people to a
 * fake one (an "open redirect"). So only the pages that have a Like button are
 * accepted, matched from the first character to the last. Anything else goes to
 * the feed.
 */
const { text } = require('./validation/signup');

const LIKE_PAGES = /^\/(feed(\?(before|after)=\d+)?|posts\/\d+)$/;

function safeReturnTo(value) {
  const address = text(value);
  return LIKE_PAGES.test(address) ? address : '/feed';
}

module.exports = { safeReturnTo };
