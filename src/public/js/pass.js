'use strict';

/*
  The student pass on the log in and sign up pages drops in and swings (see "pass-drop" in
  app.css). Nobody wants to type in a moving box, so as soon as someone clicks or tabs into
  the pass, this script brings it to rest in a third of a second.

  Without this script the pass still drops in, swings and stops by itself.
*/
(function () {
  const REST_MS = 350;

  const pass = document.querySelector('.pass-drop');
  if (!pass) return;

  /** Moves one part from where it is now to its resting place. */
  function bringToRest(part) {
    const now = getComputedStyle(part); // where the swing has moved it to
    const from = { translate: now.translate, rotate: now.rotate };
    part.style.animation = 'none'; // stops the swing
    part.animate([from, { translate: 'none', rotate: 'none' }], { duration: REST_MS, easing: 'ease-out' });
  }

  pass.addEventListener('focusin', function () {
    bringToRest(pass);
    bringToRest(pass.querySelector('.form-column'));
  }, { once: true });
})();
