'use strict';

const express = require('express');
const users = require('../models/users');
const { hashPassword, checkPassword } = require('../passwords');
const { validateSignup, text } = require('../validation/signup');
const { requireVisitor } = require('../middleware/auth');
const { startSession, endSession } = require('../middleware/session');
const { logAction } = require('../log');

const router = express.Router();

// Messages the login page may show. The address holds only the short name, so
// nobody can craft a link that puts their own words on our page.
const NOTICES = {
  'login-required': 'Log in to see that page.',
  'logged-out': 'You are logged out.',
};

// --- Sign up -----------------------------------------------------------------

function showSignup(res, { values = {}, errors = {} } = {}) {
  // Pass on only what the page shows again. The password is never sent back.
  const { username = '', email = '' } = values;
  const failed = Object.keys(errors).length > 0;
  res
    .status(failed ? 422 : 200)
    .render('signup', { title: 'Sign up', values: { username, email }, errors });
}

router.get('/signup', requireVisitor, (req, res) => showSignup(res));

router.post('/signup', requireVisitor, async (req, res) => {
  const { values, errors } = validateSignup(req.body);
  if (Object.keys(errors).length > 0) return showSignup(res, { values, errors });

  let userId;
  try {
    const passwordHash = await hashPassword(values.password);
    userId = await users.create({ username: values.username, email: values.email, passwordHash });
  } catch (err) {
    const field = users.takenField(err);
    if (!field) throw err; // a real problem: let the central error handler deal with it
    errors[field] = `That ${field} is already taken.`;
    return showSignup(res, { values, errors });
  }

  await startSession(req, userId);
  logAction(req, 'sign-up', { user: userId });
  res.redirect('/feed');
});

// --- Log in ------------------------------------------------------------------

function showLogin(res, { status = 200, login = '', error = null, notice = null } = {}) {
  res.status(status).render('login', { title: 'Log in', login, error, notice });
}

router.get('/login', requireVisitor, (req, res) => {
  const known = Object.hasOwn(NOTICES, req.query.notice);
  showLogin(res, { notice: known ? NOTICES[req.query.notice] : null });
});

router.post('/login', requireVisitor, async (req, res) => {
  const login = text(req.body?.login).trim();
  const password = text(req.body?.password);

  if (!login || !password) {
    return showLogin(res, {
      status: 422,
      login,
      error: 'Enter your email or username, and your password.',
    });
  }

  const user = await users.findByLogin(login);
  const correct = await checkPassword(password, user?.password_hash);
  if (!correct) {
    // Never log what was typed: people sometimes type their password in the name box.
    // The number of an existing account shows if somebody is guessing its password.
    logAction(req, 'log-in-failed', { account: user?.user_id });
    // One message for both cases, so it does not reveal which accounts exist.
    return showLogin(res, {
      status: 401,
      login,
      error: 'That login or password is not correct.',
    });
  }

  await startSession(req, user.user_id);
  logAction(req, 'log-in', { user: user.user_id });
  res.redirect('/feed');
});

// --- Log out -----------------------------------------------------------------

// POST, not GET, so that a link or an image on another page cannot log anyone out.
router.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.redirect('/login?notice=logged-out');
});

module.exports = router;
