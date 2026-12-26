'use strict';

const os = require('os');
const path = require('path');
const express = require('express');

const { createSessionMiddleware } = require('./middleware/session');
const { loadUser } = require('./middleware/auth');
const { sameOrigin } = require('./middleware/same-origin');
const { requestLog } = require('./middleware/request-log');
const { notFound, handleError } = require('./middleware/errors');
const { renderPage } = require('./page-maker');
const { compressedFiles } = require('./compressed-files');
const { fileVersions } = require('./file-versions');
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
  // Also only on AWS: find each part of a page once, not again for every request.
  if (config.source === 'ssm') app.engine('ejs', renderPage);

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
  const publicDir = path.join(__dirname, 'public');
  const { file, cacheTime } = fileVersions(publicDir, { onAws: config.source === 'ssm' });
  app.locals.file = file; // the pages use it for the addresses of our .css and .js files
  app.use(cacheTime); // how long browsers may keep a file. It must come before the lines that send one
  // Only on AWS: text files compressed, from memory. What it does not send, the next line does.
  if (config.source === 'ssm') app.use(compressedFiles(publicDir));
  app.use(express.static(publicDir));

  // After health checks and static files, so that those are not logged.
  app.use(requestLog);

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

  app.use(notFound); // anything not matched above
  app.use(handleError);

  return app;
}

module.exports = { createApp };
