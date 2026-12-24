'use strict';

/** Adding, replacing and removing your own avatar. */
const express = require('express');
const users = require('../models/users');
const { addImageLinks } = require('../image-links');
const { StorageError } = require('../storage');
const { requireLogin } = require('../middleware/auth');
const { readImageForm } = require('../middleware/upload');

const router = express.Router();

// As with the bio, the address holds no username. The person to change always
// comes from the session, so nobody can change someone else's avatar.
async function showForm(req, res, { error = null, status = 200 } = {}) {
  const profile = await users.findProfile(req.user.username, req.user.user_id);
  await addImageLinks([profile]);
  res.status(status).render('avatar', { title: 'Your avatar', profile, error });
}

router.get('/avatar', requireLogin, (req, res) => showForm(req, res));

router.post('/avatar', requireLogin, readImageForm, async (req, res) => {
  const error = req.imageError || (req.image ? null : 'Choose an image first.');
  if (error) return showForm(req, res, { error, status: 422 });

  try {
    await users.setAvatar(req.user.user_id, req.image);
  } catch (err) {
    if (!(err instanceof StorageError)) throw err;
    return showForm(req, res, {
      error: 'Your image could not be saved, so your avatar has not changed. Try again in a minute.',
      status: 503,
    });
  }
  backToProfile(req, res);
});

router.post('/avatar/remove', requireLogin, async (req, res) => {
  await users.removeAvatar(req.user.user_id);
  backToProfile(req, res);
});

// The ending is for public/js/like.js: the second half of a double-click must not
// press something on the profile.
function backToProfile(req, res) {
  res.redirect(`/u/${req.user.username}#avatar`);
}

module.exports = router;
