'use strict';

/** Profile pages, Follow and Unfollow, and editing your own bio. */
const express = require('express');
const users = require('../models/users');
const posts = require('../models/posts');
const follows = require('../models/follows');
const { isUsername } = require('../validation/signup');
const { validateBio, readId } = require('../validation/post');
const { pageAddress } = require('../return-to');
const { addImageLinks } = require('../image-links');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Runs before every /u/ route below. It finds the person, or leaves this file,
// and Express then reaches the "Not found" page in app.js.
router.use('/u/:username', requireLogin, async (req, res, next) => {
  const { username } = req.params;
  // Check the spelling rules first: to MySQL, "bén" and "ben" are the same name.
  req.profile = isUsername(username) ? await users.findProfile(username, req.user.user_id) : null;
  next(req.profile ? undefined : 'router');
});

router.get('/u/:username', async (req, res) => {
  const { profile } = req;
  const address = `/u/${profile.username}`;
  const before = readId(req.query.before);
  const after = readId(req.query.after);

  const page = await posts.findByUser(profile.user_id, req.user.user_id, { before, after });

  // Nothing beyond this bookmark, for example because those posts were deleted.
  if ((before || after) && page.items.length === 0) return res.redirect(address);

  await addImageLinks([profile, ...page.items]);
  res.render('profile', {
    title: `@${profile.username}`,
    profile,
    isMe: profile.user_id === req.user.user_id,
    page,
    address,
    returnTo: pageAddress(address, { before, after }),
  });
});

// Two addresses, not one that switches, for the same reason as Like and Unlike:
// a request that arrives twice gives the same result as one.
router.post('/u/:username/follow', async (req, res) => {
  if (req.profile.user_id === req.user.user_id) {
    return res.status(422).render('error', {
      title: 'That is you',
      message: 'You cannot follow yourself. Your own posts are already in your feed.',
    });
  }
  await follows.add(req.user.user_id, req.profile.user_id);
  returnToProfile(req, res);
});

router.post('/u/:username/unfollow', async (req, res) => {
  await follows.remove(req.user.user_id, req.profile.user_id);
  returnToProfile(req, res);
});

// Nothing on the page is called "follow", so the browser does not scroll. The
// ending only tells public/js/like.js that a Follow button brought us here.
function returnToProfile(req, res) {
  res.redirect(`/u/${req.profile.username}#follow`);
}

// --- My own bio --------------------------------------------------------------

// The address holds no username. The person to change always comes from the
// session, so nobody can edit someone else's bio.
router.get('/bio', requireLogin, async (req, res) => {
  const { bio } = await users.findProfile(req.user.username, req.user.user_id);
  res.render('bio', { title: 'Edit your bio', values: { bio }, errors: {} });
});

router.post('/bio', requireLogin, async (req, res) => {
  const { values, errors } = validateBio(req.body);
  if (Object.keys(errors).length > 0) {
    return res.status(422).render('bio', { title: 'Edit your bio', values, errors });
  }
  await users.updateBio(req.user.user_id, values.bio);
  res.redirect(`/u/${req.user.username}`);
});

module.exports = router;
