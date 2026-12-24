'use strict';

/**
 * Runs the real src/server.js as its own program, with the settings it has on AWS
 * (CONFIG_SOURCE=ssm). A small web server takes the place of Parameter Store.
 */
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');

const ROOT = path.join(__dirname, '..');

/** `values` maps a name such as "db/host" to its value. Other names are refused. */
async function startPretendParameterStore(t, values) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const piece of req) body += piece;
    const { Name } = JSON.parse(body);
    const Value = values[Name.replace('/campuscircle/', '')];
    res.setHeader('Content-Type', 'application/x-amz-json-1.1');
    if (Value !== undefined) return res.end(JSON.stringify({ Parameter: { Name, Value } }));
    res.statusCode = 400;
    res.end(JSON.stringify({ __type: 'AccessDeniedException', message: `not authorized: ${Name}` }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/** Starts the app and waits until it listens or ends. */
async function runApp(t, { parameters = {}, env = {}, nodeOptions = [] } = {}) {
  const store = await startPretendParameterStore(t, {
    'db/host': '127.0.0.1', 'db/name': 'test', 'db/user': 'test', 'db/password': 'db-password-value',
    's3/bucket': 'pretend-bucket', 'session/secret': 'session-secret-value', ...parameters,
  });
  const port = env.PORT || (await freePort());
  const child = spawn(process.execPath, [...nodeOptions, path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT,
    // Everything a .env file could contain is set here, so that file changes nothing.
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      CONFIG_SOURCE: 'ssm', AWS_REGION: 'ap-southeast-1', PORT: String(port),
      DB_HOST: '', DB_PORT: '1', DB_NAME: '', DB_USER: '', DB_PASSWORD: '', DB_SSL: 'false',
      S3_BUCKET: '', SESSION_SECRET: '',
      AWS_PROFILE: '', AWS_ACCESS_KEY_ID: 'made-up', AWS_SECRET_ACCESS_KEY: 'made-up',
      AWS_ENDPOINT_URL_SSM: store, AWS_ENDPOINT_URL_S3: 'http://127.0.0.1:1',
      ...env,
    },
  });
  const app = { base: `http://127.0.0.1:${port}`, port, output: '', errorOutput: '', child };
  child.stdout.on('data', (data) => (app.output += data));
  child.stderr.on('data', (data) => (app.errorOutput += data));
  app.ended = new Promise((resolve) => child.once('close', resolve)); // gives the exit code
  app.lines = () => app.output.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  t.after(async () => {
    child.kill();
    await app.ended;
  });

  const listening = new Promise((resolve) => {
    child.stdout.on('data', () => app.output.includes('listening on port') && resolve());
  });
  await Promise.race([listening, app.ended]);
  return app;
}

module.exports = { runApp };
