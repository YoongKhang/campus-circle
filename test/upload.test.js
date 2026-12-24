'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const express = require('express');
const { once } = require('node:events');
const { readImageForm } = require('../src/middleware/upload');
const { MAX_IMAGE_BYTES, NOT_AN_IMAGE, DAMAGED } = require('../src/image-file');
const images = require('../test-support/images');

/** A small app of our own that answers with what readImageForm found. */
async function startApp(t) {
  const app = express();
  app.post('/', readImageForm, (req, res) => {
    app.answers.push(req.imageError);
    res.json({ text: req.body?.postText, type: req.image?.type, size: req.image?.data.length, error: req.imageError });
  });
  app.use((err, req, res, next) => res.status(500).json({ problem: err.type || String(err) }));
  app.answers = [];
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  app.port = server.address().port;
  app.send = async (parts) => {
    const form = new FormData();
    for (const [name, value, fileName] of parts) {
      if (fileName) form.append(name, new Blob([value], { type: 'image/jpeg' }), fileName);
      else form.append(name, value);
    }
    return (await fetch(`http://127.0.0.1:${app.port}`, { method: 'POST', body: form })).json();
  };
  return app;
}

test('reads the text and the image, and cleans the image', async (t) => {
  const { send } = await startApp(t);
  const answer = await send([['postText', 'Hello'], ['image', images.photo, 'me.jpg']]);
  assert.equal(answer.text, 'Hello');
  assert.equal(answer.type, 'image/jpeg');
  assert.ok(answer.size < images.photo.length);
});

test('the content decides, not the name of the file or the type the browser sends', async (t) => {
  const { send } = await startApp(t);
  assert.equal((await send([['image', images.png, '../../page.html']])).type, 'image/png');
  assert.equal((await send([['image', '<script>alert(1)</script>', 'photo.jpg']])).error, NOT_AN_IMAGE);
  assert.equal((await send([['image', images.photo.subarray(0, 600), 'photo.jpg']])).error, DAMAGED);
});

test('no image is fine', async (t) => {
  const { send } = await startApp(t);
  assert.deepEqual(await send([['postText', 'Hello']]), { text: 'Hello' });
});

test('a file over 5 MB gets a message and the text is kept, exactly 5 MB is still read', async (t) => {
  const { send } = await startApp(t);
  const big = (size) => [['postText', 'Hello'], ['image', Buffer.alloc(size), 'big.jpg']];
  const tooBig = await send(big(MAX_IMAGE_BYTES + 1));
  assert.match(tooBig.error, /larger than 5 MB/);
  assert.equal(tooBig.text, 'Hello');
  assert.equal((await send(big(MAX_IMAGE_BYTES))).error, NOT_AN_IMAGE);
});

test('two images, or a file in another field, get a message', async (t) => {
  const { send } = await startApp(t);
  const photo = ['image', images.photo, 'a.jpg'];
  assert.match((await send([photo, photo])).error, /only one/);
  assert.match((await send([['other', images.photo, 'a.jpg']])).error, /only one/);
});

test('text over 100 KB gets the "too long" page', async (t) => {
  const { send } = await startApp(t);
  assert.deepEqual(await send([['postText', 'x'.repeat(101 * 1024)]]), { problem: 'entity.too.large' });
});

test('an upload that stops halfway gives no image, and the app keeps working', async (t) => {
  const app = await startApp(t);
  const socket = net.connect(app.port, '127.0.0.1');
  socket.write(
    'POST / HTTP/1.1\r\nHost: test\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 9000\r\n\r\n' +
      '--x\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\n\r\n'
  );
  socket.write(images.photo);
  await new Promise((resolve) => setTimeout(resolve, 200));
  socket.destroy();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(app.answers, ['The form did not arrive completely. Try again.']);
  assert.equal((await app.send([['postText', 'Hello']])).text, 'Hello');
});
