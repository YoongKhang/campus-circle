'use strict';

/**
 * How long connections to this app stay open, and how they are closed when the
 * app stops.
 *
 * A browser or a load balancer keeps a connection open after a request, to use
 * it again for the next one. If the app closes it first, a request can arrive
 * at that same moment and get lost: the load balancer then shows "502 Bad
 * Gateway". So the app must wait longer than the load balancer does, which is
 * 60 seconds unless somebody changes it. Node.js waits only 5.
 */
const IDLE_TIMEOUT_MS = 65 * 1000;
// The time allowed for the first part of a request to arrive. Keep it a little
// above the idle time, so that this limit never closes a waiting connection first.
const HEADERS_TIMEOUT_MS = 70 * 1000;

/** Sets the two times above and returns stop(), which closes the server. */
function manageConnections(server) {
  server.keepAliveTimeout = IDLE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;

  let requestsInProgress = 0;
  let stopping = false;

  // Runs before Express, while the headers of the answer can still be changed.
  server.prependListener('request', (req, res) => {
    requestsInProgress += 1;
    if (stopping) res.setHeader('Connection', 'close'); // ask for no more requests on this one
    // "close" comes once per request, also when the user gives up halfway.
    res.once('close', () => {
      requestsInProgress -= 1;
      if (stopping) closeIfDone();
    });
  });

  // server.close() leaves some connections open: those that have never sent a
  // request, and those that were busy when it was called. They would keep the
  // app running for another minute, so close them when no request is left.
  function closeIfDone() {
    if (requestsInProgress === 0) server.closeAllConnections();
  }

  /** Accepts nothing new, lets current requests finish, then closes the rest. */
  return function stop() {
    return new Promise((resolve) => {
      stopping = true;
      server.close(resolve);
      closeIfDone();
    });
  };
}

module.exports = { manageConnections, IDLE_TIMEOUT_MS, HEADERS_TIMEOUT_MS };
