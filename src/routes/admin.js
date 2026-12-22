'use strict';

const express = require('express');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.get('/admin', requireAdmin, (req, res) => {
  res.render('admin', { title: 'Admin' });
});

module.exports = router;
