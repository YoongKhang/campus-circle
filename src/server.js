'use strict';

const { initLog, log, logError } = require('./log');
const { loadConfig, SettingsError } = require('./config');
const db = require('./db');
const { initStorage } = require('./storage');
const { createApp } = require('./app');
const { manageConnections } = require('./connections');

async function main() {
  const config = await loadConfig();
  initLog(config);
  db.initPool(config.db);
  initStorage({ region: config.region, bucket: config.s3Bucket });

  const app = createApp(config);
  // Express calls this function also when it could not start listening.
  const server = app.listen(config.port, (err) => {
    if (err) return couldNotListen(err, config.port);
    log('app', { message: `Campus Circle listening on port ${config.port}`, settings: config.source });
  });
  const stopServer = manageConnections(server);

  // PM2 and Auto Scaling stop instances with SIGTERM/SIGINT: finish open
  // requests and close database connections cleanly.
  const shutdown = async (signal) => {
    log('app', { message: `${signal} received, shutting down` });
    setTimeout(() => process.exit(1), 10000).unref(); // give up if something hangs
    await stopServer();
    await db.closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

function couldNotListen(err, port) {
  if (err.code === 'EADDRINUSE') {
    log('error', { message: `Port ${port} is already in use, so the app cannot start. Stop the other program first.` });
  } else {
    logError(`Could not listen on port ${port}`, err);
  }
  stopWithError();
}

/** Ends the app with code 1, which means "failed", after the log is written. PM2 then starts it again. */
function stopWithError() {
  process.stderr.write('', () => process.stdout.write('', () => process.exit(1)));
}

// An error that no request and no other code took care of. We cannot know what still
// works, so log it and stop. Without this, Node.js would print the whole error, and
// a database error contains private data.
let stopping = false;
process.on('uncaughtException', (err) => {
  if (stopping) process.exit(1); // even writing the log fails
  stopping = true;
  logError('Unexpected error outside a request, stopping', err);
  stopWithError();
});

main().catch((err) => {
  // The message of a SettingsError is our own: it names the setting, never its value.
  if (err instanceof SettingsError) log('error', { message: `Could not start. ${err.message}` });
  else logError('Could not start', err);
  stopWithError();
});
