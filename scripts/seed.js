'use strict';

/**
 * Loads demo data: one admin, two students, follows, posts, a comment, a like
 * and the matching notifications. These are the "admin/test credentials" for
 * the final report.
 *
 *   npm run db:seed              # only runs if the users table is empty
 *   npm run db:seed -- --reset   # deletes ALL users (and, by cascade, all data) first
 *
 * Set SEED_PASSWORD to choose the demo password; otherwise a default is used.
 */
const bcrypt = require('bcryptjs');
const { loadConfig } = require('../src/config');
const db = require('../src/db');

const BCRYPT_ROUNDS = 12;
const DEFAULT_PASSWORD = 'CampusCircle2026!';

const USERS = [
  { username: 'admin', email: 'admin@campuscircle.test', role: 'admin', bio: 'Campus Circle moderator.' },
  { username: 'aisha', email: 'aisha@campuscircle.test', role: 'user', bio: 'Year 3 software engineering.' },
  { username: 'ben', email: 'ben@campuscircle.test', role: 'user', bio: 'Photography club and coffee.' },
];

async function main() {
  const reset = process.argv.includes('--reset');
  const password = process.env.SEED_PASSWORD || DEFAULT_PASSWORD;

  const config = await loadConfig();
  const pool = db.initPool(config.db);
  const conn = await pool.getConnection();

  try {
    const [[{ count }]] = await conn.query('SELECT COUNT(*) AS count FROM users');
    if (count > 0 && !reset) {
      console.log(`users already has ${count} row(s); nothing seeded. Use --reset to start over.`);
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    await conn.beginTransaction();
    if (reset) {
      await conn.query('DELETE FROM users'); // cascades to every other table except sessions
      await conn.query('DELETE FROM sessions');
    }

    const ids = {};
    for (const u of USERS) {
      const [result] = await conn.query(
        'INSERT INTO users (username, email, password_hash, bio, role) VALUES (?, ?, ?, ?, ?)',
        [u.username, u.email, passwordHash, u.bio, u.role]
      );
      ids[u.username] = result.insertId;
    }

    // aisha and ben follow each other; admin follows both.
    const follows = [
      [ids.aisha, ids.ben],
      [ids.ben, ids.aisha],
      [ids.admin, ids.aisha],
      [ids.admin, ids.ben],
    ];
    await conn.query('INSERT INTO follows (follower_id, following_id) VALUES ?', [follows]);

    const [p1] = await conn.query('INSERT INTO posts (user_id, content) VALUES (?, ?)', [
      ids.aisha,
      'First week of the cloud computing project. Who else is fighting with security groups?',
    ]);
    await conn.query('INSERT INTO posts (user_id, content) VALUES (?, ?)', [
      ids.ben,
      'Photography club meets Friday 5pm at the library steps. Everyone welcome!',
    ]);
    await conn.query('INSERT INTO posts (user_id, content) VALUES (?, ?)', [
      ids.admin,
      'Welcome to Campus Circle. Be kind, and report anything that breaks the rules.',
    ]);

    // ben comments on and likes aisha's post, which notifies aisha twice.
    await conn.query('INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)', [
      p1.insertId,
      ids.ben,
      'Same here. Check the outbound rules too!',
    ]);
    await conn.query('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', [ids.ben, p1.insertId]);
    await conn.query(
      'INSERT INTO notifications (user_id, actor_id, type, post_id) VALUES ?',
      [[
        [ids.aisha, ids.ben, 'comment', p1.insertId],
        [ids.aisha, ids.ben, 'like', p1.insertId],
        [ids.aisha, ids.ben, 'follow', null],
        [ids.ben, ids.aisha, 'follow', null],
      ]]
    );

    await conn.commit();

    console.log('Demo data loaded. Log in with any of these (same password for all):');
    for (const u of USERS) console.log(`  ${u.role.padEnd(5)}  ${u.email}`);
    console.log(
      process.env.SEED_PASSWORD
        ? '  password: the value of SEED_PASSWORD'
        : `  password: ${DEFAULT_PASSWORD}  (set SEED_PASSWORD to use your own on AWS)`
    );
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
    await db.closePool();
  }
}

main().catch((err) => {
  console.error('Seeding failed:', err.message);
  process.exit(1);
});
