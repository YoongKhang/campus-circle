'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readImage, MAX_IMAGE_BYTES, NOT_AN_IMAGE, DAMAGED, TOO_MANY_PIXELS } = require('../src/image-file');
const images = require('../test-support/images');

const PRIVATE_WORDS = ['GPSLatitude', 'PhoneMaker', 'http://ns.adobe.com'];
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_START = images.png.subarray(0, 8);

for (const [name, type, extension] of [
  ['photo', 'image/jpeg', 'jpg'],
  ['progressivePhoto', 'image/jpeg', 'jpg'],
  ['png', 'image/png', 'png'],
]) {
  test(`${name}: accepted, and the place and phone model are removed`, () => {
    const before = images[name];
    assert.ok(before.includes('GPSLatitude') && before.includes('PhoneMaker'));

    const { image, error } = readImage(before);
    assert.equal(error, undefined);
    assert.equal(image.type, type);
    assert.equal(image.extension, extension);
    for (const word of PRIVATE_WORDS) assert.ok(!image.data.includes(word), word);
    // Cleaning it again changes nothing, so the result is a complete image.
    assert.ok(readImage(image.data).image.data.equals(image.data));
  });

  test(`${name}: cut off at any point, it is damaged and never crashes`, () => {
    const whole = readImage(images[name]).image.data;
    for (let length = 8; length < whole.length; length += 1) {
      assert.equal(readImage(whole.subarray(0, length)).error, DAMAGED, `${length} bytes`);
    }
  });
}

test('the picture data stays the same, byte for byte', () => {
  // In a JPEG it runs from the scan marker (FF DA) to the end marker (FF D9).
  const picture = (file) => {
    const start = file.lastIndexOf(Buffer.from([0xff, 0xda]));
    return file.subarray(start, file.indexOf(Buffer.from([0xff, 0xd9]), start) + 2);
  };
  assert.ok(picture(readImage(images.photo).image.data).equals(picture(images.photo)));
});

test('a photo that lies on its side keeps the note that says how to turn it', () => {
  const { data } = readImage(images.photo).image;
  const note = data.indexOf('Exif\0\0');
  assert.equal(data.readUInt16BE(note + 16), 0x0112); // the number for "orientation"
  assert.equal(data.readUInt16BE(note + 24), 6);
});

test('other files are refused, whatever they are called', () => {
  for (const file of ['', 'hello', '<svg onload="alert(1)">', 'GIF89a', '%PDF-1.7', 'RIFF1234WEBPVP8 ']) {
    assert.equal(readImage(Buffer.from(file)).error, NOT_AN_IMAGE);
  }
  assert.equal(readImage(randomBytes(1000).fill(0, 0, 1)).error, NOT_AN_IMAGE);
});

test('random bytes after a real beginning are damaged, and never crash', () => {
  for (let i = 0; i < 2000; i += 1) {
    const rest = randomBytes(1 + (i % 700));
    assert.equal(readImage(Buffer.concat([JPEG_START, rest])).error, DAMAGED);
    assert.equal(readImage(Buffer.concat([PNG_START, rest])).error, DAMAGED);
  }
});

test('images with a few changed bytes never crash', () => {
  for (const name of ['photo', 'progressivePhoto', 'png']) {
    for (let i = 0; i < 2000; i += 1) {
      const file = Buffer.from(images[name]);
      const changes = randomBytes(12);
      for (let c = 0; c < 12; c += 3) file[changes.readUInt16BE(c) % file.length] = changes[c + 2];
      const { image, error } = readImage(file);
      assert.ok(image || error);
    }
  }
});

test('a PNG with one changed byte in its picture is damaged', () => {
  const file = Buffer.from(images.png);
  file[file.indexOf('IDAT') + 20] ^= 1;
  assert.equal(readImage(file).error, DAMAGED);
});

test('a small file that claims to be a huge picture is refused', () => {
  const file = Buffer.from(readImage(images.photo).image.data);
  const size = file.indexOf(Buffer.from([0xff, 0xc0])) + 5;
  file.writeUInt16BE(60000, size); // height
  file.writeUInt16BE(60000, size + 2); // width
  assert.equal(readImage(file).error, TOO_MANY_PIXELS);
});

test('the largest files made to be slow do not keep the app waiting', () => {
  const fill = (start, part) => Buffer.concat([start, Buffer.alloc(MAX_IMAGE_BYTES - start.length, part)]);
  const { data } = readImage(images.photo).image;
  const untilPicture = data.subarray(0, data.length - 2);
  const emptyChunk = Buffer.from([0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0x35, 0xaf, 0x06, 0x1e]);
  const slowFiles = [
    fill(untilPicture, Buffer.from([0xff, 0x00])), // looks like a marker at every second byte
    fill(untilPicture, Buffer.from([0xff])),
    fill(JPEG_START.subarray(0, 2), Buffer.from([0xff, 0xdb, 0x00, 0x02])), // over a million empty parts
    fill(JPEG_START.subarray(0, 2), Buffer.from([0xff, 0xe1, 0x00, 0x02])),
    fill(images.png.subarray(0, 33), emptyChunk),
  ];
  for (const file of slowFiles) {
    const start = performance.now();
    assert.equal(readImage(file).error, DAMAGED);
    assert.ok(performance.now() - start < 300); // about 30 on a laptop
  }
});
