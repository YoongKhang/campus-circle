'use strict';

/*
  Stops a second click on "Post" or "Save avatar" while an image is being sent. An
  upload can take many seconds, and a second click would send everything again and
  post it twice. Forms that can hold a file are the ones with this enctype.
*/
for (const form of document.querySelectorAll('form[enctype="multipart/form-data"]')) {
  const button = form.querySelector('button[type="submit"]');
  const label = button.textContent;
  let sending = false;

  form.addEventListener('submit', (event) => {
    if (sending) {
      event.preventDefault();
      return;
    }
    sending = true;
    button.textContent = 'Sending…';
  });

  // The Back button can bring this page back exactly as it was left.
  window.addEventListener('pageshow', () => {
    sending = false;
    button.textContent = label;
  });
}
