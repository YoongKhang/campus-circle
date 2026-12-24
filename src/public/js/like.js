'use strict';

/*
  Makes a double-click on Like, Follow or "Mark all as read" count once.

  All of them reload the page. Like and Follow come back as their opposite: Unlike
  or Unfollow. The second half of a double-click would then land on the new page
  and undo the first, or open another post. So when one of these buttons has just
  brought the reader back here (the address ends in #post-57, #follow or #read),
  clicks do nothing for the first half second. That is the time Windows allows between
  the two halves of a double-click.
*/
const DOUBLE_CLICK_MS = 500;
const AFTER_A_BUTTON = /^#(post-\d+|follow|read)$/;

document.addEventListener('click', (event) => {
  // timeStamp is when the click happened, in milliseconds since the browser asked
  // for this page. It stays right even if a slow page handles the click late.
  if (AFTER_A_BUTTON.test(location.hash) && event.timeStamp < DOUBLE_CLICK_MS) {
    event.preventDefault();
  }
});
