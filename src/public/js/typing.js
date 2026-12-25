'use strict';

/*
  The headline of the welcome page: "Be the first to know." and "Be the first to post."
  Only the last word changes. It is deleted letter by letter, and the other one is typed.

  The words are in home.ejs, and app.css keeps enough space for the longer one, so
  nothing on the page moves. Without this script, and for people who ask their device
  for less motion, the headline stays "Be the first to know."
*/
(function () {
  const TYPE_MS = 190; // between two letters
  const DELETE_MS = 150;
  const WAIT_MS = 4000; // when the word is complete
  const EMPTY_MS = 900; // after the last letter is deleted, before the next word starts

  const box = document.querySelector('.typing');
  if (!box) return;
  const text = box.querySelector('span');
  const words = [box.dataset.first, box.dataset.second];
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let current = 0; // which of the two words
  let letters = words[0].length; // how many of its letters are on the page
  let deleting = true; // the page starts with the whole first word, so delete it next
  let timer;

  /** Adds or removes one letter, and decides what comes after it. */
  function step() {
    letters += deleting ? -1 : 1;
    text.textContent = words[current].slice(0, letters);
    if (letters === 0) {
      current = 1 - current; // 0 becomes 1, and 1 becomes 0
      deleting = false;
    } else if (letters === words[current].length) {
      deleting = true;
    }
    planNextStep();
  }

  function planNextStep() {
    let wait = deleting ? DELETE_MS : TYPE_MS;
    if (letters === 0) wait = EMPTY_MS;
    if (letters === words[current].length) wait = WAIT_MS;
    timer = setTimeout(step, wait);
  }

  /** Runs at the start, when the tab is hidden or shown, and when the motion setting changes. */
  function startOrStop() {
    clearTimeout(timer);
    box.classList.toggle('is-typing', !lessMotion.matches); // shows the cursor
    if (lessMotion.matches) {
      current = 0;
      letters = words[0].length;
      deleting = true;
      text.textContent = words[0];
    } else if (!document.hidden) {
      planNextStep(); // goes on with the letter where it stopped
    }
  }

  document.addEventListener('visibilitychange', startOrStop);
  lessMotion.addEventListener('change', startOrStop);
  startOrStop();
})();
