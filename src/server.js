'use strict';

const { loadConfig } = require('./config');
const db = require('./db');
const { createApp } = require('./app');

async function main() {
  const config = await loadConfig();
  db.initPool(config.db);

  const app = createApp(config);
  const server = app.listen(config.port, () => {
    console.log(`Campus Circle listening on port ${config.port} (settings from ${config.source})`);
  });

  // PM2 and Auto Scaling stop instances with SIGTERM/SIGINT: finish open
  // requests and close database connections cleanly.
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await db.closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Startup failed:', err.message);
  process.exit(1);
});
