'use strict';

/*
  Runs at the top of the feed, before anything of it is visible. Right after a log in or a sign up
  (see welcome.js) it adds the class "arriving", and app.css lets the posts drop in. At any other
  time the feed just opens.
*/
if (sessionStorage.getItem('arriving')) {
  sessionStorage.removeItem('arriving'); // only once
  document.documentElement.classList.add('arriving');
}
