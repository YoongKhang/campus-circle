'use strict';

/*
  Sends the log in and sign up forms without loading the page again. After a mistake, only
  the inside of the student pass changes, so the campus picture never flashes and the people
  on the plaza keep moving, also when someone presses the button many times.

  The server does not know the difference: it gets the same form and answers with the same
  page, and this script takes the part it needs from that page.
  Without this script the browser sends the form itself and loads the whole page.
*/
(function () {
  const SLOW_MS = 600; // after this time the button says that we are still waiting

  const pass = document.querySelector('.pass');
  if (!pass) return;
  let sending = false; // one form at a time: more presses do nothing until the answer is here

  /** Shows the new inside of the pass, and brings the reader to the message in it. */
  function show(newBody) {
    pass.querySelector('.pass-body').replaceWith(newBody);
    newBody.querySelector('[role="alert"]')?.focus();
  }

  /** The server did not answer. What was typed stays in the form. */
  function showNoAnswer(form) {
    const body = pass.querySelector('.pass-body');
    body.querySelector('.alert')?.remove();
    const message = document.createElement('div');
    message.className = 'alert alert-danger';
    message.setAttribute('role', 'alert');
    message.tabIndex = -1;
    message.textContent = 'We cannot reach Campus Circle. Check your connection and try again.';
    form.before(message);
    message.focus();
  }

  async function send(form) {
    const button = form.querySelector('button[type="submit"]');
    const label = button.textContent;
    const slow = setTimeout(() => { button.textContent = 'Please wait…'; }, SLOW_MS);

    let answer, html;
    try {
      // "manual": do not fetch the feed here, because the browser opens it in the next step
      answer = await fetch(form.action, {
        method: 'POST',
        body: new URLSearchParams(new FormData(form)),
        redirect: 'manual',
      });
      html = await answer.text();
    } catch {
      clearTimeout(slow);
      button.textContent = label;
      showNoAnswer(form);
      return false;
    }
    clearTimeout(slow);

    // The server sends people who are logged in to another page: the feed.
    if (answer.type === 'opaqueredirect') {
      if (pass.isConnected) {
        const words = form.matches('[action="/signup"]') ? 'Welcome' : 'Welcome back';
        try {
          await showWelcome(pass, words); // see welcome.js
        } catch (error) { // this must not stop anyone: the feed just opens without the show
          console.error(error);
        }
      }
      location.assign('/feed');
      return true;
    }

    if (!pass.isConnected) return false; // visitor-pages.js has shown another page in the meantime

    const page = new DOMParser().parseFromString(html, 'text/html');
    const newBody = page.querySelector('.pass-body');
    if (newBody) {
      show(newBody);
    } else { // an error page, such as "We will be right back"
      document.title = page.title;
      document.body.replaceWith(page.body);
    }
    return false;
  }

  // On the pass, not on the form, because the form is replaced after every mistake.
  pass.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    sending = await send(event.target); // stays true while the browser opens the feed
  });

  // "sending" is still true when the browser leaves for the feed. The Back button can then bring this
  // page back from memory, with "Please wait…" and the password still in it. So take the pass off the
  // page when we leave, and load the page again when it comes back: that gives an empty form, and the
  // server sends people who are logged in to the feed.
  window.addEventListener('pagehide', () => { if (sending) pass.remove(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted && sending) location.reload(); });
})();
