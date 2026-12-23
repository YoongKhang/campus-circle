'use strict';

/**
 * Checks the sign-up form.
 *
 * Returns the cleaned values, plus one message for each field that needs
 * fixing. An empty `errors` object means the form is valid.
 */
const USERNAME = /^[A-Za-z0-9_]{3,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // something@something.something
const MAX_EMAIL_LENGTH = 255; // the size of users.email
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72; // bcrypt ignores everything after byte 72

// A form can send the same field twice, which arrives as an array. Accept text only.
const text = (value) => (typeof value === 'string' ? value : '');

function validateSignup(body = {}) {
  const username = text(body.username).trim();
  const email = text(body.email).trim().toLowerCase();
  const password = text(body.password);
  const confirmPassword = text(body.confirmPassword);
  const errors = {};

  if (!username) {
    errors.username = 'Enter a username.';
  } else if (!USERNAME.test(username)) {
    errors.username = 'Use 3 to 30 letters, numbers or underscores, with no spaces.';
  }

  if (!email) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL.test(email) || email.length > MAX_EMAIL_LENGTH) {
    errors.email = 'Enter an email address like name@example.com.';
  }

  if (!password) {
    errors.password = 'Enter a password.';
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  } else if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
    errors.password = 'Use a shorter password. The limit is 72 characters, or fewer with emoji or accents.';
  } else if (password !== confirmPassword) {
    errors.confirmPassword = 'The passwords do not match. Type them again.';
  }

  return { values: { username, email, password }, errors };
}

/** True if this could be a username. Used for addresses such as /u/ben. */
const isUsername = (value) => USERNAME.test(text(value));

module.exports = { validateSignup, isUsername, text };
