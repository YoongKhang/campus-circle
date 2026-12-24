'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { once } = require('node:events');
const { manageConnections } = require('../src/connections');

// A small server of our own: /slow answers after 300 milliseconds.
async function startServer(t) {
  const server = http.createServer((req, res) => {
    setTimeout(() => res.end('finished'), req.url === '/slow' ? 300 : 0);
  });
  const stop = manageConnections(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { server, stop };
}

/** Opens a connection and, if there is one, sends the start of a request. */
async function connect(server, textToSend) {
  const socket = net.connect(server.address().port, '127.0.0.1');
  const connection = { socket, received: '', closed: once(socket, 'close') };
  socket.on('data', (data) => { connection.received += data; });
  await once(server, 'connection');
  if (textToSend) {
    socket.write(textToSend);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return connection;
}

const request = (path) => `GET ${path} HTTP/1.1\r\nHost: test\r\n\r\n`;

test('idle connections stay open longer than the load balancer keeps them (60 seconds)', async (t) => {
  const { server } = await startServer(t);
  assert.equal(server.keepAliveTimeout, 65000);
  assert.ok(server.headersTimeout > server.keepAliveTimeout + server.keepAliveTimeoutBuffer);
});

test('stopping does not wait for connections that nobody is using', { timeout: 5000 }, async (t) => {
  const { server, stop } = await startServer(t);
  const connections = [
    await connect(server), // opened, but never used
    await connect(server, request('/')), // answered, now waiting for the next request
    await connect(server, 'GET / HTTP/1.1\r\nHo'), // a request that never finishes arriving
  ];
  const start = performance.now();
  await stop();
  await Promise.all(connections.map((connection) => connection.closed));
  assert.ok(performance.now() - start < 1000);
});

test('stopping lets a request in progress finish, then closes its connection', { timeout: 5000 }, async (t) => {
  const { server, stop } = await startServer(t);
  const unused = await connect(server);
  const busy = await connect(server, request('/slow'));
  await stop();
  await Promise.all([unused.closed, busy.closed]);
  assert.match(busy.received, /^HTTP\/1\.1 200 OK/);
  assert.match(busy.received, /finished/);
});

test('while stopping, the next request on an open connection is answered, then the connection closes', { timeout: 5000 }, async (t) => {
  const { server, stop } = await startServer(t);
  const slow = await connect(server, request('/slow'));
  const other = await connect(server, request('/slow'));
  const stopped = stop();
  // Sent before the first answer: the server takes them one after the other.
  other.socket.write(request('/'));
  await stopped;
  await Promise.all([slow.closed, other.closed]);
  assert.equal(other.received.match(/HTTP\/1\.1 200 OK/g).length, 2);
  assert.match(other.received, /Connection: close/);
});
