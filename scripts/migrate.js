'use strict';

/**
 * Creates the database (if needed) and applies db/schema.sql.
 *
 *   npm run db:migrate
 *
 * Locally it uses .env. On an EC2 instance run it with CONFIG_SOURCE=ssm so it
 * reads the RDS details from Parameter Store; RDS is in private subnets, so it
 * can only be reached from inside the VPC.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { loadConfig } = require('../src/config');
const { connectionOptions } = require('../src/db');

async function main() {
  const config = await loadConfig();
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');

  const conn = await mysql.createConnection({
    ...connectionOptions(config.db, { withDatabase: false }),
    multipleStatements: true,
  });

  try {
    const dbName = mysql.escapeId(config.db.database);
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS ${dbName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE ${dbName}`);
    await conn.query(schema);

    const [tables] = await conn.query('SHOW TABLES');
    console.log(`Schema applied to ${config.db.database} on ${config.db.host}. Tables:`);
    for (const row of tables) console.log('  - ' + Object.values(row)[0]);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
