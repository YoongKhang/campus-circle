'use strict';

const os = require('os');
const path = require('path');
const express = require('express');

const healthRoutes = require('./routes/health');

function createApp(config) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // requests arrive through the Application Load Balancer
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  // Values every page can use.
  app.locals.appName = 'Campus Circle';
  app.locals.servedBy = os.hostname();

  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.use(healthRoutes);

  app.get('/', (req, res) => {
    res.render('home', { title: 'Home' });
  });

  // 404 for anything not matched above.
  app.use((req, res) => {
    res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' });
  });

  // Central error handler: log the detail, show the user a friendly page.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
    res.status(err.status || 500).render('error', {
      title: 'Something went wrong',
      message: 'Sorry, something went wrong on our side. Please try again.',
    });
  });

  return app;
}

module.exports = { createApp };
