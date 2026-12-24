'use strict';

/**
 * Reads a form that can hold one image, in a field called "image". Afterwards the
 * route finds the text in req.body, and either req.image (checked and cleaned) or
 * req.imageError (a message for the user).
 *
 * Put it after requireLogin, so that nobody can make us read a file without
 * logging in. The file stays in memory and is never written to the server's disk.
 */
const multer = require('multer');
const { readImage, MAX_IMAGE_BYTES } = require('../image-file');

const receive = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 1,
    fields: 10,
    fieldSize: 100 * 1024, // the same 100 KB as for forms without an image
  },
}).single('image');

async function readImageForm(req, res, next) {
  const err = await new Promise((resolve) => receive(req, res, resolve));

  if (err?.code === 'LIMIT_FIELD_VALUE') {
    err.type = 'entity.too.large'; // app.js then shows "That is too long"
    throw err;
  }
  if (err) {
    req.imageError = messageFor(err);
  } else if (req.file) {
    const { image, error } = readImage(req.file.buffer);
    req.image = image;
    req.imageError = error;
  }
  req.file = null; // the original may contain a place: nobody should use it by mistake
  next();
}

function messageFor(err) {
  if (err.code === 'LIMIT_FILE_SIZE') return 'This image is larger than 5 MB. Choose a smaller one.';
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return 'Choose only one image.';
  return 'The form did not arrive completely. Try again.';
}

module.exports = { readImageForm };
