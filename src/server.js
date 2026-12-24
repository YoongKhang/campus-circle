'use strict';

const { loadConfig } = require('./config');
const db = require('./db');
const { initStorage } = require('./storage');
const { createApp } = require('./app');
const { manageConnections } = require('./connections');

async function main() {
  const config = await loadConfig();
  db.initPool(config.db);
  initStorage({ region: config.region, bucket: config.s3Bucket });

  const app = createApp(config);
  const server = app.listen(config.port, () => {
    console.log(`Campus Circle listening on port ${config.port} (settings from ${config.source})`);
  });
  const stopServer = manageConnections(server);

  // PM2 and Auto Scaling stop instances with SIGTERM/SIGINT: finish open
  // requests and close database connections cleanly.
  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), 10000).unref(); // give up if something hangs
    await stopServer();
    await db.closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Startup failed:', err.message);
  process.exit(1);
});
