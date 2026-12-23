'use strict';

/*
  Makes a double-click on Like count once.

  Liking reloads the page and scrolls to the same post. The second half of a
  double-click would then land on the new page: on the button, which now says
  Unlike, or on another post, which would open. So when Like has just brought the
  reader back here (the address ends in #post-57), clicks do nothing for the first
  half second. That is the time Windows allows between the two halves of a
  double-click.
*/
const DOUBLE_CLICK_MS = 500;

document.addEventListener('click', (event) => {
  // performance.now() counts from the moment the browser asked for this page.
  if (location.hash.startsWith('#post-') && performance.now() < DOUBLE_CLICK_MS) {
    event.preventDefault();
  }
});
