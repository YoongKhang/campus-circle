'use strict';

/**
 * The error pages. They never use the database, and they never show technical
 * details: those are in the log.
 */
const { logError } = require('../log');

// Error codes that mean "MySQL cannot be used now", not "our code has a bug".
const DATABASE_DOWN = new Set([
  'DATABASE_SILENT', // our own two time limits, see src/db.js
  'NO_FREE_CONNECTION',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'PROTOCOL_CONNECTION_LOST',
  'ER_CON_COUNT_ERROR', // too many connections
  'ER_SERVER_SHUTDOWN',
  'ER_CLIENT_INTERACTION_TIMEOUT',
  'ER_OPTION_PREVENTS_STATEMENT', // the database is read-only for a moment, while RDS switches over
]);

/** For every address that no route answered. */
function notFound(req, res) {
  showPage(req, res, 404, { title: 'Not found', message: 'That page does not exist.' });
}

/** Express sends every error in a request here. It needs all four parameters to know that. */
// eslint-disable-next-line no-unused-vars
function handleError(err, req, res, next) {
  if (err.type === 'request.aborted') return; // the visitor left while sending a form

  if (res.headersSent) {
    // Too late for an error page: the visitor already has the first part. Close the
    // connection, so that the browser knows the rest is missing. Do not call
    // next(err): Express would then print the error with its message.
    logError('Failed while sending an answer', err, { code: req.code });
    return res.destroy();
  }

  if (DATABASE_DOWN.has(err.code)) {
    logError('Could not use the database', err, { code: req.code });
    return showPage(req, res, 503, {
      title: 'We will be right back',
      message: `Campus Circle cannot reach its database at the moment. ${whatNext(req)}`,
      hideMenu: true, // we do not know who is logged in, and "Log in" would confuse people
    });
  }

  if (err.status === 413) {
    return showPage(req, res, 413, {
      title: 'That is too long',
      message: 'The text you sent is too long to save. Go back, shorten it and try again.',
    });
  }
  if (err instanceof URIError) {
    return showPage(req, res, 400, {
      title: 'That address does not work',
      message: 'Check it for typing mistakes, or start again from the home page.',
    });
  }
  // Other mistakes in what the browser sent, such as a form we cannot read.
  if (err.status >= 400 && err.status < 500) {
    return showPage(req, res, err.status, {
      title: 'We could not read that',
      message: 'Something was wrong with the form. Go back and try again.',
    });
  }

  logError('Unexpected error', err, { code: req.code });
  showPage(req, res, 500, {
    title: 'Something went wrong',
    message: 'Sorry, something went wrong on our side. Please try again.',
    code: req.code,
  });
}

/** After a time-out, a change may be saved although we never got MySQL's answer. */
function whatNext(req) {
  return req.method === 'GET'
    ? 'Please try again in a minute.'
    : 'Your last change may not be saved. Please check in a minute, before you try again.';
}

function showPage(req, res, status, page) {
  res.status(status).set('Cache-Control', 'no-store');
  res.render('error', page, (err, html) => {
    if (!err) return res.send(html);
    // The error page itself is broken. Send something that needs no template.
    logError('The error page does not work', err, { code: req.code });
    res.send(plainPage(page));
  });
}

function plainPage({ title, message, code }) {
  const codeLine = code ? `<p>Code: ${code}</p>` : '';
  return `<!doctype html><title>${title}</title><h1>${title}</h1><p>${message}</p>${codeLine}<p><a href="/">Back to home</a></p>`;
}

module.exports = { notFound, handleError };
