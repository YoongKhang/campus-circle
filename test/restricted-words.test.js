'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { findRestrictedWords } = require('../src/restricted-words');

test('finds a whole word, in capitals or small letters', () => {
  for (const text of ['this is a scam', 'SCAM!', '(Scam)', 'anti-scam talk', '_scam_', "a scam's end", 'scam😀', '这是一个scam。']) {
    assert.deepStrictEqual(findRestrictedWords(text), ['scam'], text);
  }
});

test('does not match letters inside a longer word', () => {
  for (const text of ['scampi for lunch', 'cheater', 'spammy', 'scam2026', 'scamé', '']) {
    assert.deepStrictEqual(findRestrictedWords(text), [], text);
  }
  assert.deepStrictEqual(findRestrictedWords('my class passed', ['ass']), []);
});

test('finds each word once, also when one starts like another', () => {
  assert.deepStrictEqual(findRestrictedWords('Spam, scams, SPAM and cheating'), ['spam', 'scams', 'cheating']);
});

test('reads the list as plain text, and an empty list matches nothing', () => {
  assert.deepStrictEqual(findRestrictedWords('abc and a.c', ['a.c']), ['a.c']);
  assert.deepStrictEqual(findRestrictedWords('anything', []), []);
});
