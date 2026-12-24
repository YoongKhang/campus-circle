// The "+" button goes to the post box. Put the cursor there too.
(function () {
  var box = document.getElementById('postText');
  if (box && location.hash === '#postText') box.focus();
  window.addEventListener('hashchange', function () {
    if (box && location.hash === '#postText') box.focus();
  });
})();
