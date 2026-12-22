'use strict';

/**
 * Password hashing. Only the bcrypt hash is ever stored, never the password.
 *
 * bcrypt adds a random salt to each hash, so two users with the same password
 * get different hashes. Cost 12 makes every guess slow for an attacker.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ROUNDS = 12;

// A hash of a random value that nobody knows. See checkPassword().
const decoyHash = bcrypt.hash(crypto.randomUUID(), ROUNDS);

function hashPassword(password) {
  return bcrypt.hash(password, ROUNDS);
}

/**
 * Returns true if the password matches the stored hash.
 *
 * When the user does not exist there is no hash, so compare with the decoy
 * instead. The answer then takes just as long, and the response time does not
 * reveal which accounts exist.
 */
async function checkPassword(password, storedHash) {
  const matches = await bcrypt.compare(password, storedHash || (await decoyHash));
  return Boolean(storedHash) && matches;
}

module.exports = { hashPassword, checkPassword };
