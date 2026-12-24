'use strict';

/*
  Makes a double-click on one of our buttons count once: Post, Like, Follow, "Mark
  all as read", Delete, "Keep post" and the avatar buttons.

  All of them load a page, and the second half of a double-click lands on that new
  page. There it could press something else: Unlike, "Delete post" on the "Are you
  sure?" page, or "Keep post" on the next post, which has moved up. So when one of
  these buttons has just brought the reader here, clicks do nothing for the first
  half second. That is the time Windows allows between the two halves of a
  double-click. The end of the address, such as #post-57 or #kept, tells us.
*/
const DOUBLE_CLICK_MS = 500;
const AFTER_A_BUTTON = /^#(post-\d+|follow|read|confirm|deleted|kept|avatar|posted)$/;

document.addEventListener('click', (event) => {
  // timeStamp is when the click happened, in milliseconds since the browser asked
  // for this page. It stays right even if a slow page handles the click late.
  if (AFTER_A_BUTTON.test(location.hash) && event.timeStamp < DOUBLE_CLICK_MS) {
    event.preventDefault();
  }
});
