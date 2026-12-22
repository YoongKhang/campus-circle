'use strict';

/**
 * Stops CSRF (Cross-Site Request Forgery): another website submitting a form
 * to this app in the name of a logged-in user.
 *
 * Browsers add an Origin header to every form they submit, naming the site the
 * form came from, and a page cannot fake it. It must match the address this
 * request was sent to (the Host header). Comparing the two works on a laptop
 * and behind the load balancer without writing any address in the code.
 */
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null; // browsers send the word "null" when they hide the origin
  }
}

function sameOrigin(req, res, next) {
  if (READ_ONLY.has(req.method)) return next();

  // Tools such as curl and k6 send no Origin. They carry nobody's cookies, so
  // they cannot be used for this attack.
  const origin = req.get('origin');
  if (origin === undefined) return next();

  const host = (req.get('host') || '').toLowerCase();
  if (hostOf(origin) === host) return next();

  res.status(403).render('error', {
    title: 'Form blocked',
    message: 'This form was sent from another website. Open Campus Circle and try again.',
  });
}

module.exports = { sameOrigin };
