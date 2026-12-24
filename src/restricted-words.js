'use strict';

/**
 * Finds restricted words in a post. The list is in config/restricted-words.json
 * and is read when the app starts, so a changed list needs a restart.
 */
const restrictedWords = require('../config/restricted-words.json');

// Whole words only: a match may not have one of these beside it, so "class" is
// safe even if a shorter word inside it is on the list. The letters are Latin ones
// (a to z, and é, ñ and so on). Chinese has no spaces between words, so "这是scam"
// must still match.
const LETTER_OR_DIGIT = '[\\p{Script=Latin}\\p{M}\\p{N}]';

/** The restricted words in this text, in small letters, each one once. */
function findRestrictedWords(content, words = restrictedWords) {
  if (words.length === 0) return []; // an empty pattern would match everything

  // RegExp.escape makes characters such as "." in the list mean themselves.
  const anyWord = words.map((word) => RegExp.escape(word)).join('|');
  const pattern = new RegExp(
    `(?<!${LETTER_OR_DIGIT})(?:${anyWord})(?!${LETTER_OR_DIGIT})`,
    'giu' // g: find all of them, i: capitals or small letters, u: understand all languages
  );
  const found = content.match(pattern) || [];
  return [...new Set(found.map((word) => word.toLowerCase()))];
}

module.exports = { findRestrictedWords };
