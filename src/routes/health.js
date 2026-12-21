'use strict';

const os = require('os');
const express = require('express');

const router = express.Router();

/**
 * Load balancer health check.
 *
 * Deliberately does NOT query the database: if RDS fails over or is stopped,
 * the instances should still pass, so Auto Scaling does not replace healthy
 * web servers. It only proves the Node.js process is up and answering.
 */
router.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    host: os.hostname(), // shows which instance answered, handy in the ALB demo
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = router;
