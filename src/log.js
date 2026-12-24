'use strict';

/**
 * The app's log. Every event is one line of JSON (JavaScript Object Notation) on
 * stdout. PM2 saves the lines to a file, and CloudWatch can search their fields.
 *
 * Private data must never get in here: no passwords, emails, usernames, IP
 * addresses, text that somebody typed, cookies or image links. So pass only
 * numbers and fixed words. Never pass err.message: MySQL's message about a taken
 * email, for example, contains that email.
 */
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAX_PLACES = 5;

let showDetails = false;
let output = process.stdout;

/** Called once at the start. On a laptop, the terminal also shows the whole error. */
function initLog({ source, output: other = process.stdout }) {
  showDetails = source === 'env';
  output = other; // tests catch the lines with this
}

/** Writes one line. Fields that are undefined are left out. */
function log(type, fields) {
  const line = JSON.stringify({ time: new Date().toISOString(), type, ...fields });
  output.write(`${line}\n`);
}

/** Something somebody did that we may have to look up later, such as deleting a post. */
function logAction(req, action, fields) {
  log('action', { action, user: req.user?.user_id, ...fields, code: req.code });
}

/** `message` is our own sentence. About the error itself we log only safe details. */
function logError(message, err, fields) {
  log('error', {
    message,
    ...fields,
    error: safeWord(err?.name),
    errorCode: safeWord(err?.code),
    at: placesInCode(err),
  });
  if (showDetails) console.error(fullText(err));
}

/** Names and codes such as TypeError or ER_DUP_ENTRY. Leaves out anything that is not one word. */
function safeWord(value) {
  return /^\w{1,60}$/.test(value) ? value : undefined;
}

/**
 * The files and lines where the error happened, such as "src/models/posts.js:57".
 *
 * The error's stack starts with its message, so we do not copy the stack. We pick
 * out only what looks like one of our own files.
 */
function placesInCode(err) {
  const find = (text, ending) => {
    const places = [];
    for (const piece of String(text ?? '').split(ROOT).slice(1)) {
      const match = /^[\\/]((?:src|scripts|node_modules)[\w@.\\/-]*\.(\w+)):(\d+)/.exec(piece);
      if (match?.[2] === ending) places.push(`${match[1].replaceAll('\\', '/')}:${match[3]}`);
    }
    return places;
  };

  // For a page template, only the message has the right line number.
  const all = new Set([...find(err?.message, 'ejs').slice(0, 1), ...find(err?.stack, 'js')]);
  const ours = [...all].filter((place) => !place.startsWith('node_modules'));
  return ours.length > 0 ? ours.slice(0, MAX_PLACES) : [...all].slice(0, 1);
}

function fullText(err) {
  const { message, stack } = err ?? {};
  if (!stack) return String(message ?? err);
  // The stack of an error in a page template lacks the message that shows the line.
  return stack.includes(message) ? stack : `${message}\n${stack}`;
}

module.exports = { initLog, log, logAction, logError };
