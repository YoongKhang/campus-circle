'use strict';

const users = require('../models/users');

/**
 * Finds out who is making the request.
 *
 * The session holds only the user_id. Reading the user from MySQL each time
 * means a deleted account or a changed role takes effect on the next click.
 */
async function loadUser(req, res, next) {
  req.user = null;
  if (req.session.userId) {
    req.user = await users.findById(req.session.userId);
  }
  res.locals.currentUser = req.user; // so every page can show who is logged in

  if (req.user) {
    // Do not keep private pages in the browser. After logging out on a shared
    // computer, the Back button must not show them.
    res.set('Cache-Control', 'no-store');
  }
  next();
}

/** Lets logged-in users through and sends everyone else to the login page. */
function requireLogin(req, res, next) {
  if (!req.user) return res.redirect('/login?notice=login-required');
  next();
}

/** Lets admins through. Other logged-in users get a 403 (Forbidden) page. */
function requireAdmin(req, res, next) {
  requireLogin(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).render('error', {
        title: 'Admins only',
        message: 'Your account does not have access to this page.',
      });
    }
    next();
  });
}

/** Keeps logged-in users away from the sign-up and login forms. */
function requireVisitor(req, res, next) {
  if (req.user) return res.redirect('/feed');
  next();
}

module.exports = { loadUser, requireLogin, requireAdmin, requireVisitor };
