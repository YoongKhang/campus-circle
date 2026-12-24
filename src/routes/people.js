'use strict';

/** The People page: find someone by username. */
const express = require('express');
const users = require('../models/users');
const { text } = require('../validation/signup');
const { addImageLinks } = require('../image-links');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

router.get('/people', requireLogin, async (req, res) => {
  // Pages show usernames as @ben, so accept a search typed that way too.
  const search = text(req.query.q).trim().replace(/^@/, '');
  const { people, hasMore } = await users.findPeople(req.user.user_id, search);
  await addImageLinks(people);
  res.render('people', { title: 'People', search, people, hasMore });
});

module.exports = router;
