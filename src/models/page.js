'use strict';

/**
 * Reads one page of a long list, newest first. The feed, profiles and
 * notifications all use it.
 *
 * Pages are split with a bookmark: the number of the row where the last page
 * stopped. "Skip the first 20" would show a row twice whenever a new one arrives
 * while you are reading, because every older row moves down one place.
 */
const db = require('../db');

const PAGE_SIZE = 20;
const FROM_THE_TOP = Number.MAX_SAFE_INTEGER; // higher than any row's number, for the first page

/**
 * The first argument describes the list:
 *   older, newer  the SQL for reading down from the bookmark, or up from it
 *   params        makes the values for the ? placeholders from a bookmark and a limit
 *   key           the column that holds the row's number
 *
 * The second is where to start: `before` for rows older than that number, `after`
 * for newer ones, or neither for the first page.
 *
 * Each query asks for one row more than a page holds. The extra one is not shown:
 * it only tells us whether another page exists.
 */
async function readPage({ older, newer, params, key }, { before = null, after = null } = {}) {
  const readingUp = after !== null && before === null;
  const rows = readingUp
    ? await db.query(newer, params(after, PAGE_SIZE + 1))
    : await db.query(older, params(before ?? FROM_THE_TOP, PAGE_SIZE + 1));

  const items = rows.slice(0, PAGE_SIZE);
  if (readingUp) items.reverse(); // it was read upwards, so turn it the right way round
  if (items.length === 0) return { items, newerThan: null, olderThan: null };

  // There is always a page in the direction we came from.
  const hasMore = rows.length > PAGE_SIZE;
  const hasNewer = readingUp ? hasMore : before !== null;
  const hasOlder = readingUp ? true : hasMore;
  return {
    items,
    // The bookmarks for the "Newer" and "Older" buttons, or null for no button.
    newerThan: hasNewer ? items[0][key] : null,
    olderThan: hasOlder ? items[items.length - 1][key] : null,
  };
}

module.exports = { readPage };
