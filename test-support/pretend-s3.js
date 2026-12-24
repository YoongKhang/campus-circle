'use strict';

/**
 * A small web server that behaves like S3, so the tests need no AWS account. The
 * real AWS package talks to it, with made-up access keys. Files stay in memory.
 */
const http = require('http');
const { once } = require('events');

async function startPretendS3() {
  const files = new Map(); // "/bucket/key" -> { data, type }
  const s3 = { files, requests: [], answer: null };

  const server = http.createServer(async (req, res) => {
    const name = req.url.split('?')[0];
    s3.requests.push(req.method);
    // A test can put a function here to answer one or more requests differently.
    if (s3.answer && s3.answer(req, res) !== 'as usual') return;

    const pieces = [];
    try {
      for await (const piece of req) pieces.push(piece);
    } catch {
      return; // the app stopped sending
    }
    if (req.method === 'PUT') {
      files.set(name, { data: Buffer.concat(pieces), type: req.headers['content-type'] });
      res.end();
    } else if (req.method === 'DELETE') {
      files.delete(name);
      res.writeHead(204).end();
    } else {
      const file = files.get(name);
      if (!file) return refuse(res, 404, 'NoSuchKey');
      res.writeHead(200, { 'Content-Type': file.type }).end(file.data);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  // The AWS package reads these. Real settings of this computer must not be used.
  for (const name of ['AWS_PROFILE', 'AWS_SESSION_TOKEN', 'AWS_CREDENTIAL_EXPIRATION']) delete process.env[name];
  process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${server.address().port}`;
  process.env.AWS_ACCESS_KEY_ID = 'made-up';
  process.env.AWS_SECRET_ACCESS_KEY = 'made-up';

  s3.stop = () => {
    server.close();
    server.closeAllConnections();
  };
  return s3;
}

/** Answers with an error, written the way S3 writes it. */
function refuse(res, status, code) {
  res.writeHead(status, { 'Content-Type': 'application/xml' });
  res.end(`<Error><Code>${code}</Code><Message>Pretend error</Message></Error>`);
}

module.exports = { startPretendS3, refuse };
