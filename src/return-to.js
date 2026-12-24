'use strict';

/**
 * The addresses of pages that show posts, so that Like, Delete and "Keep post" can
 * come back to the page they were on.
 */
const { text } = require('./validation/signup');

const PAGES_WITH_POSTS = [
  /^\/feed(\?(before|after)=\d+)?$/,
  /^\/posts\/\d+$/,
  /^\/u\/[A-Za-z0-9_]{3,30}(\?(before|after)=\d+)?$/,
  /^\/admin(\?(before|after)=\d+)?$/,
];

/** The address of one page of posts, with its bookmark if it has one. */
function pageAddress(path, { before, after }) {
  if (before) return `${path}?before=${before}`;
  if (after) return `${path}?after=${after}`;
  return path;
}

/**
 * Checks the address that a form says it came from.
 *
 * Anyone can change what a form sends. Redirecting to whatever it says would let
 * a link on our site send people to a fake one (an "open redirect"). So only the
 * pages above are accepted, matched from the first character to the last.
 * Anything else goes to the feed.
 */
function safeReturnTo(value) {
  const address = text(value);
  return PAGES_WITH_POSTS.some((page) => page.test(address)) ? address : '/feed';
}

module.exports = { pageAddress, safeReturnTo };
