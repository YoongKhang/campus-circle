'use strict';

/*
  Makes a double-click on Like or Follow count once.

  Both reload the page, and the button comes back as its opposite: Unlike or
  Unfollow. The second half of a double-click would then land on the new page and
  undo the first, or open another post. So when one of these buttons has just
  brought the reader back here (the address ends in #post-57 or #follow), clicks
  do nothing for the first half second. That is the time Windows allows between
  the two halves of a double-click.
*/
const DOUBLE_CLICK_MS = 500;
const AFTER_LIKE_OR_FOLLOW = /^#(post-\d+|follow)$/;

document.addEventListener('click', (event) => {
  // timeStamp is when the click happened, in milliseconds since the browser asked
  // for this page. It stays right even if a slow page handles the click late.
  if (AFTER_LIKE_OR_FOLLOW.test(location.hash) && event.timeStamp < DOUBLE_CLICK_MS) {
    event.preventDefault();
  }
});
