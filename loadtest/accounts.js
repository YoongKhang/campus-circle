'use strict';

/**
 * Adds and removes the test accounts that loadtest/feed.js logs in with.
 *
 *   node loadtest/accounts.js add       adds 20 accounts with 15 posts each
 *   node loadtest/accounts.js remove    deletes them and everything they made
 *
 * It first shows the database and what it is going to do. It changes nothing
 * until you type "yes". `add` takes the password from LOADTEST_PASSWORD, so that
 * the password is not in this file or in the command.
 *
 * Only the servers can reach the database on AWS, so run it on one of them there,
 * with CONFIG_SOURCE=ssm.
 */
const readline = require('node:readline/promises');
const { loadConfig } = require('../src/config');
const db = require('../src/db');
const { hashPassword } = require('../src/passwords');

const ACCOUNTS = 20; // feed.js uses the same number
const POSTS_EACH = 15;
const FOLLOWS_EACH = 5;
const EMAIL_DOMAIN = '@loadtest.invalid'; // no real address can end in .invalid
const MIN_PASSWORD_LENGTH = 12; // anyone on the internet can try these accounts on AWS

const twoDigits = (n) => String(n).padStart(2, '0');
const nameOf = (n) => `loadtest_${twoDigits(n)}`;

/** A mistake by the person running this. The message is enough, so no details are shown. */
class Refused extends Error {}

/**
 * Counts the test accounts and all others. A test account has both the name and
 * the email domain, so a student who happens to be called loadtest_x is never one.
 */
async function lookUp(conn) {
  const [ours] = await conn.query(
    'SELECT user_id FROM users WHERE username LIKE ? AND email LIKE ?',
    ['loadtest\\_%', `%${EMAIL_DOMAIN}`] // \_ is a real underscore; a bare _ means "any letter"
  );
  const [[{ total }]] = await conn.query('SELECT COUNT(*) AS total FROM users');
  return { ids: ours.map((row) => row.user_id), others: total - ours.length };
}

async function add(conn, password) {
  const hash = await hashPassword(password); // once: all test accounts share the password
  const ids = [];
  for (let n = 1; n <= ACCOUNTS; n += 1) {
    const [result] = await conn.query(
      'INSERT INTO users (username, email, password_hash, bio) VALUES (?, ?, ?, ?)',
      [nameOf(n), `${nameOf(n)}${EMAIL_DOMAIN}`, hash, 'Account for the load test.']
    );
    ids.push(result.insertId);
  }

  // Everyone follows the next five, and the last ones follow the first ones. They
  // follow only each other, so real people get no likes or notifications from them.
  const follows = ids.flatMap((id, i) =>
    Array.from({ length: FOLLOWS_EACH }, (_, step) => [id, ids[(i + step + 1) % ACCOUNTS]])
  );
  await conn.query('INSERT INTO follows (follower_id, following_id) VALUES ?', [follows]);

  // feed.js looks for the first sentence to know that it got the right page. The
  // accounts take turns, so that a feed shows posts by different people.
  const posts = [];
  for (let post = 1; post <= POSTS_EACH; post += 1) {
    ids.forEach((id, i) => {
      posts.push([
        id,
        `Load test post ${twoDigits(post)} by ${nameOf(i + 1)}. This text is about as long as a ` +
          'normal post, so that the page has a realistic size. It goes away after the test.',
      ]);
    });
  }
  await conn.query('INSERT INTO posts (user_id, content) VALUES ?', [posts]);
}

async function remove(conn, ids) {
  // Logins are not linked to users in the database, so they do not go by themselves.
  // Find them first and then delete exactly those rows, so nobody else has to wait.
  const [logins] = await conn.query(
    "SELECT session_id FROM sessions WHERE JSON_VALUE(data, '$.userId') IN (?)",
    [ids]
  );
  if (logins.length > 0) {
    await conn.query('DELETE FROM sessions WHERE session_id IN (?)', [
      logins.map((row) => row.session_id),
    ]);
  }
  // Their posts, likes, follows and notifications go too (ON DELETE CASCADE).
  await conn.query('DELETE FROM users WHERE user_id IN (?)', [ids]);
}

/** Resolves to true only if the answer is exactly "yes". Ctrl+C counts as no. */
async function confirm() {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => {
    prompt.once('close', () => resolve(''));
    prompt.question('Type "yes" to continue: ').then(resolve, () => resolve(''));
  });
  prompt.close();
  return answer.trim() === 'yes';
}

async function main() {
  const action = process.argv[2];
  if (action !== 'add' && action !== 'remove') {
    throw new Refused('Use: node loadtest/accounts.js add   or   node loadtest/accounts.js remove');
  }
  const password = process.env.LOADTEST_PASSWORD || '';
  if (action === 'add' && password.length < MIN_PASSWORD_LENGTH) {
    throw new Refused(`Set LOADTEST_PASSWORD first, with at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const config = await loadConfig();
  // Like the seed script, this uses a connection without the app's 10-second limit.
  const conn = await db.initPool(config.db).getConnection();
  const { ids, others } = await lookUp(conn);

  console.log(`Database: ${config.db.database} on ${config.db.host}`);
  if (action === 'add') {
    if (ids.length > 0) {
      throw new Refused(`It already has ${ids.length} test accounts. Remove those first.`);
    }
    console.log(
      `This ADDS ${ACCOUNTS} accounts, ${nameOf(1)} to ${nameOf(ACCOUNTS)}, with ${ACCOUNTS * POSTS_EACH} posts.`
    );
  } else {
    if (ids.length === 0) throw new Refused('It has no test accounts, so there is nothing to remove.');
    const [[{ posts }]] = await conn.query(
      'SELECT COUNT(*) AS posts FROM posts WHERE user_id IN (?)',
      [ids]
    );
    console.log(`This REMOVES ${ids.length} test accounts with their ${posts} posts, and their likes.`);
  }
  console.log(`The ${others} other accounts stay as they are.`);

  if (!(await confirm())) throw new Refused('You did not type "yes", so nothing was changed.');

  // All or nothing: if one step fails, MySQL undoes the others.
  await conn.beginTransaction();
  try {
    if (action === 'add') await add(conn, password);
    else await remove(conn, ids);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  }

  const after = await lookUp(conn);
  console.log(`Done. Test accounts: ${after.ids.length}. Other accounts: ${others} before, ${after.others} after.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Refused ? err.message : `Failed, nothing was changed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit()); // do not wait for the open database connection
