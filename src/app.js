'use strict';

const os = require('os');
const path = require('path');
const express = require('express');

const { createSessionMiddleware } = require('./middleware/session');
const { loadUser } = require('./middleware/auth');
const { sameOrigin } = require('./middleware/same-origin');
const { formatTime } = require('./format-time');
const { canDelete } = require('./permissions');
const { findRestrictedWords } = require('./restricted-words');
const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const feedRoutes = require('./routes/feed');
const deleteRoutes = require('./routes/delete');
const postRoutes = require('./routes/posts');
const profileRoutes = require('./routes/profiles');
const avatarRoutes = require('./routes/avatar');
const peopleRoutes = require('./routes/people');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');

// Error codes that mean "MySQL cannot be reached", not "our code has a bug".
const DATABASE_DOWN = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'PROTOCOL_CONNECTION_LOST',
]);

function createApp(config) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // requests arrive through the Application Load Balancer
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  // On AWS, read each page template once and keep it in memory. Reading them again
  // for every request made the feed at least six times slower. On a laptop they are
  // read every time, so a changed .ejs file shows after a refresh.
  app.set('view cache', config.source === 'ssm');

  // Values every page can use.
  app.locals.appName = 'Campus Circle';
  app.locals.servedBy = os.hostname();
  app.locals.formatTime = formatTime;
  app.locals.canDelete = canDelete;
  app.locals.findRestrictedWords = findRestrictedWords;

  // The order matters: Express runs these from top to bottom.
  // Health checks come first, so they never need a session or the database.
  app.use(healthRoutes);

  // Stylesheets, the font and the icon come before sessions for the same reason:
  // loading them must not query the database.
  // Files in vendor/ have their version in the name, so browsers may keep them.
  const publicDir = path.join(__dirname, 'public');
  app.use('/vendor', express.static(path.join(publicDir, 'vendor'), { maxAge: '30d', immutable: true }));
  app.use(express.static(publicDir));

  app.use(sameOrigin);
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(createSessionMiddleware(config.sessionSecret));
  app.use(loadUser);

  app.use(authRoutes);
  app.use(feedRoutes);
  app.use(deleteRoutes); // before postRoutes, which shows "Not found" for a post that is gone
  app.use(postRoutes);
  app.use(profileRoutes);
  app.use(avatarRoutes);
  app.use(peopleRoutes);
  app.use(notificationRoutes);
  app.use(adminRoutes);

  // 404 for anything not matched above.
  app.use((req, res) => {
    res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' });
  });

  // Central error handler: log the detail, show the user a friendly page.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // Log the stack, not the whole error object: database errors carry the full
    // SQL, which can include password hashes and session IDs.
    console.error(
      `[${new Date().toISOString()}] ${req.method} ${req.path} ${err.code || ''}`,
      err.stack || err
    );

    if (DATABASE_DOWN.has(err.code)) {
      return res.status(503).render('error', {
        title: 'We will be right back',
        message: 'Campus Circle cannot reach its database at the moment. Please try again in a minute.',
      });
    }
    // A form over the 100 KB limit set above, such as a whole essay pasted into a post.
    if (err.type === 'entity.too.large') {
      return res.status(413).render('error', {
        title: 'That is too long',
        message: 'The text you sent is too long to save. Go back, shorten it and try again.',
      });
    }
    res.status(err.status || 500).render('error', {
      title: 'Something went wrong',
      message: 'Sorry, something went wrong on our side. Please try again.',
    });
  });

  return app;
}

module.exports = { createApp };
