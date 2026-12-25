'use strict';

/*
  The welcome, log in and sign up pages have the same picture. When a link goes from one of them
  to another, this script gets the new page and changes only what stands in front of the picture.
  So the picture never flashes, and the people on the plaza (campus-life.js) just walk on.

  The server does not know the difference: it sends the same whole pages as always.
  Whenever something is not as expected, the browser opens the page in the normal way.
  Without this script it always does that.
*/
(function () {
  const PAGES = ['/', '/login', '/signup'];

  const main = document.querySelector('main');
  let shown = location.pathname + location.search; // the page we see now, without the #part
  let latest = 0; // a number for each visit, so that only the last click counts

  /** Changes everything in front of the picture. The canvas with the people stays where it is. */
  function swap(page) {
    const newMain = page.querySelector('main');
    document.title = page.title;
    document.body.className = page.body.className;
    main.className = newMain.className;
    const canvas = main.querySelector('.campus-life');
    for (const old of [...main.childNodes]) {
      // Not old.remove(): a script that is still loading would then run on the new page. adoptNode moves
      // the old part out of this document, and the browser does not run its scripts any more.
      if (old !== canvas) page.adoptNode(old);
    }
    main.append(...newMain.childNodes);

    // A script in a page that we add ourselves does not run. A new copy of it does.
    for (const old of main.querySelectorAll('script')) {
      const script = document.createElement('script');
      script.src = old.src;
      old.replaceWith(script);
    }

    scrollTo(0, 0);
    // Tells screen readers that there is a new page, and Tab starts at its beginning.
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }

  /** Gets one of our three pages, or null if the answer is something else. */
  async function getPage(address) {
    try {
      // "manual": people who are logged in are sent to the feed, and that needs a normal visit
      const answer = await fetch(address, { redirect: 'manual' });
      const page = new DOMParser().parseFromString(await answer.text(), 'text/html');
      return answer.ok && page.body.matches('.layout-hero, .layout-split') ? page : null;
    } catch {
      return null; // no connection
    }
  }

  /** Shows another page. "openNormally" is what to do when that does not work. */
  async function show(address, { newInHistory, openNormally }) {
    const visit = ++latest;
    const page = await getPage(address);
    if (visit !== latest) return; // another link was clicked in the meantime
    if (!page || !main.isConnected) return openNormally(); // not connected: send-form.js shows an error page

    shown = address.pathname + address.search;
    if (newInHistory) history.pushState(null, '', address);
    const lessMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !lessMotion) {
      const fade = document.startViewTransition(() => swap(page)); // the browser fades one into the other
      fade.ready.catch(() => {}); // it skips the fade in a hidden tab, and that is fine
    } else {
      swap(page);
    }
  }

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return; // a new tab or window
    if (link.origin !== location.origin || !PAGES.includes(link.pathname) || link.hash) return;

    if (!main.isConnected) return; // send-form.js shows an error page now

    event.preventDefault();
    const address = new URL(link.href);
    show(address, {
      newInHistory: address.href !== location.href,
      openNormally: () => location.assign(address),
    });
  });

  // The Back and Forward buttons. They also run this for a #part of the same page: nothing to do then.
  window.addEventListener('popstate', () => {
    latest++; // an answer that is still on its way is for a page we do not want any more
    if (location.pathname + location.search === shown) return;
    show(new URL(location.href), { newInHistory: false, openNormally: () => location.reload() });
  });
})();
