'use strict';

const express = require('express');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Visitors see the welcome page; logged-in users go straight to their feed.
router.get('/', (req, res) => {
  if (req.user) return res.redirect('/feed');
  res.render('home', { title: 'Welcome' });
});

router.get('/feed', requireLogin, (req, res) => {
  res.render('feed', { title: 'Feed' });
});

module.exports = router;
