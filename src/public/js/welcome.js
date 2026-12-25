'use strict';

/*
  After a correct log in or sign up: the pass is "tapped", a tick and a greeting appear on it, and
  the pass becomes the menu of the feed. The tick ends where the logo is. Then send-form.js opens
  the feed, and arrive.js lets the posts drop in there.

  The real feed is loaded in a hidden frame behind the campus. From it we take the username, the
  background, and the exact places of the menu and the logo. So this also fits on a phone, where
  the menu is at the bottom, and when somebody changes the design of the feed.

  All times are in milliseconds. If anything is not as expected, there is no show, and the feed just opens.
*/
(function () {
  const FRAME_MS = 1200; // wait this long for the feed in the frame, and not longer
  const TURN = 800; // when the pass starts to change into the menu
  const TURN_MS = 640; // how long that takes
  const SMOOTH = 'cubic-bezier(0.65, 0, 0.35, 1)'; // slow, fast, slow
  const BOUNCE = 'cubic-bezier(0.3, 1.6, 0.5, 1)'; // a little too far, and back

  const HTML = `
    <iframe class="welcome-feed" src="/feed" tabindex="-1" aria-hidden="true"></iframe>
    <div class="welcome-card"><div class="welcome-card-top"></div></div>
    <svg class="welcome-tick" viewBox="0 0 96 96" aria-hidden="true">
      <circle cx="48" cy="48" r="48"/><path d="M30 50l13 13 24-28" pathLength="1"/>
    </svg>
    <p class="welcome-text" role="status"></p>`;

  /** Moves or fades one part. "forwards": it keeps its last look. The first look is in app.css or in its style. */
  function play(part, from, to, { at, ms, easing = 'ease', pseudoElement }) {
    part.animate([from, to], { delay: at, duration: ms, easing, fill: 'forwards', pseudoElement });
  }

  /** Waits until the feed is in the frame and has its styles. Its photos may come later. */
  async function feedIn(frame) {
    const end = performance.now() + FRAME_MS;
    while (performance.now() < end) {
      const page = frame.contentDocument;
      if (page?.location.pathname === '/feed' && page.readyState !== 'loading') return page;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    return null;
  }

  /** The place of a part, as styles. */
  function place({ left, top, width, height }, radius) {
    return { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, borderRadius: radius };
  }

  /** Ends when it is time to open the feed. "words" is the greeting, without the name. */
  window.showWelcome = async function (pass, words) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return;

    const box = document.createElement('div');
    box.className = 'welcome';
    box.innerHTML = HTML;
    document.body.append(box);
    // Not on "pagehide": the browser still shows this page until the feed is ready, so the campus would
    // blink. But when the Back button brings this page back from memory, the box must go.
    window.addEventListener('pageshow', (event) => { if (event.persisted) box.remove(); });

    const feed = await feedIn(box.querySelector('.welcome-feed'));
    const header = feed?.querySelector('.site-header');
    const here = header?.querySelector('[aria-current="page"]'); // "Feed" in the menu. An error page does not have it
    if (!here) return box.remove(); // also stops the frame: the browser would wait for it before it opens the feed
    const user = header.querySelector('.site-user');

    // The menu and the round thing in it where the tick goes: on a laptop the logo, on a phone "Feed".
    const isLaptop = matchMedia('(min-width: 992px)').matches;
    const menu = isLaptop ? header : header.querySelector('.site-nav');
    const goal = (isLaptop ? header.querySelector('.brand') : here).getBoundingClientRect();
    const menuPlace = place(menu.getBoundingClientRect(), feed.defaultView.getComputedStyle(menu).borderRadius);
    // For now, show only the background of the feed. The user and the number of notifications stay hidden
    // to the end: the Back button can show the last picture of this page for a moment, after a log out too.
    for (const part of header.querySelectorAll('.site-user, .nav-count')) part.style.visibility = 'hidden';
    header.style.visibility = 'hidden';
    feed.querySelector('main').style.visibility = 'hidden';
    feed.querySelector('.site-footer').style.visibility = 'hidden';

    const main = pass.parentElement;
    const card = pass.querySelector('.form-column');
    const body = pass.querySelector('.pass-body');
    for (const swing of pass.getAnimations({ subtree: true })) swing.finish(); // the pass hangs still now

    const cardPlace = card.getBoundingClientRect();
    const bodyPlace = body.getBoundingClientRect();
    // The middle of the part of the form that is in the window
    const x = cardPlace.left + cardPlace.width / 2;
    const y = (Math.max(bodyPlace.top, 0) + Math.min(bodyPlace.bottom, innerHeight)) / 2;

    // 1. Tap: the pass goes down a little. The form makes room for the tick and the greeting.
    pass.animate({ transform: ['none', 'translateY(13px)', 'none'] }, { duration: 260, easing: 'ease-in-out' });
    play(body, { opacity: 1 }, { opacity: 0 }, { at: 30, ms: 120 });

    const tick = box.querySelector('.welcome-tick');
    const tickPlace = `translate(${x}px, ${y - 40}px)`;
    play(tick, { transform: `${tickPlace} scale(0)` }, { transform: tickPlace }, { at: 80, ms: 340, easing: BOUNCE });
    play(tick.querySelector('path'), { strokeDashoffset: 1 }, { strokeDashoffset: 0 }, { at: 220, ms: 240 });

    const text = box.querySelector('.welcome-text');
    text.textContent = `${words}, ${decodeURIComponent(user.pathname.replace('/u/', ''))}`;
    text.style.left = `${x}px`;
    text.style.top = `${y + 26}px`;
    text.style.width = `${cardPlace.width - 40}px`;
    play(text, { opacity: 0, translate: '-50% 10px' }, { opacity: 1, translate: '-50% 0' }, { at: 160, ms: 240 });

    // 2. The campus goes out of focus, and its headline and the name of the app leave.
    play(main, { filter: 'blur(0)', scale: 1 }, { filter: 'blur(16px)', scale: 1.05 }, { at: 300, ms: 1000, pseudoElement: '::after' });
    for (const part of [main.querySelector('.campus-life'), main.querySelector('.headline'), document.querySelector('body > .site-header')]) {
      if (part) play(part, { opacity: 1 }, { opacity: 0 }, { at: 500, ms: 350 });
    }

    // 3. The strap goes up, and the card becomes the menu. The tick goes to its goal.
    for (const pseudoElement of ['::before', '::after']) {
      play(pass, { transform: 'none' }, { transform: 'translateY(-110vh)' }, { at: TURN - 20, ms: 620, easing: 'ease-in', pseudoElement });
    }
    const turn = { at: TURN, ms: TURN_MS, easing: SMOOTH };
    const newCard = box.querySelector('.welcome-card');
    const topHeight = `${bodyPlace.top - cardPlace.top}px`;
    Object.assign(newCard.style, place(cardPlace, '28px'));
    newCard.firstElementChild.style.height = topHeight;
    play(newCard, { opacity: 0 }, { opacity: 1 }, { at: TURN - 100, ms: 100 });
    play(card, { opacity: 1 }, { opacity: 0 }, { at: TURN, ms: 60 });
    play(newCard, place(cardPlace, '28px'), menuPlace, turn);
    play(newCard.firstElementChild, { height: topHeight }, { height: 0 }, turn);
    play(text, { opacity: 1 }, { opacity: 0 }, { at: TURN - 20, ms: 160 });
    play(tick, { transform: tickPlace }, {
      transform: `translate(${goal.left + goal.width / 2}px, ${goal.top + goal.height / 2}px) scale(${goal.width / 96})`,
    }, turn);
    play(box.querySelector('.welcome-feed'), { opacity: 0 }, { opacity: 1 }, { at: TURN, ms: TURN_MS, easing: 'ease-in-out' });

    // 4. The real menu appears where the card is now. We can open the feed at once: this page stays
    // visible until the feed is ready, and the feed starts with the same background and menu.
    await new Promise((resolve) => { setTimeout(resolve, TURN + TURN_MS); });
    header.style.visibility = '';
    play(newCard, { opacity: 1 }, { opacity: 0 }, { at: 0, ms: 140 });
    play(tick, { opacity: 1 }, { opacity: 0 }, { at: 0, ms: 140 });
    sessionStorage.setItem('arriving', 'yes'); // for arrive.js
  };
})();
