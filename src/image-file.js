'use strict';

/**
 * Checks an uploaded image and removes everything that is not needed to show it.
 *
 * A phone writes more than the picture into a photo: often the place where it was
 * taken, the time and the phone model. So we copy only the parts we know are
 * needed, and leave out the rest. The picture itself is not changed.
 *
 * The file is only read as a list of parts. It is never decoded into pixels, so
 * even a harmful file cannot use much memory or time here.
 */
const { crc32 } = require('zlib');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
// A small file can claim to be a huge picture, which would freeze the browser of
// everyone who sees it. The largest phone photos under 5 MB stay below this.
const MAX_PIXELS = 64 * 1000 * 1000;
// Real images have at most a few thousand parts. A file made of a million tiny ones
// would keep the whole app waiting for almost a second.
const MAX_PARTS = 20 * 1000;

const NOT_AN_IMAGE = 'Choose a JPEG or PNG image. This file is something else, even if its name ends in .jpg or .png.';
const DAMAGED = 'This image is damaged or incomplete. Open it and save it again, or choose another one.';
const TOO_MANY_PIXELS = 'This image is too large to show. Choose one with fewer pixels.';

/**
 * Returns { image } or { error }. The first bytes decide what the file is. Its
 * name and the type that the browser sent are never used: anyone can change them.
 */
function readImage(file) {
  let kind = null;
  if (startsWith(file, 0, [0xff, 0xd8, 0xff])) {
    kind = { type: 'image/jpeg', extension: 'jpg', clean: cleanJpeg };
  } else if (startsWith(file, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    kind = { type: 'image/png', extension: 'png', clean: cleanPng };
  }
  if (!kind) return { error: NOT_AN_IMAGE };

  const result = kind.clean(file);
  if (!result) return { error: DAMAGED };
  if (result.width * result.height > MAX_PIXELS) return { error: TOO_MANY_PIXELS };
  return { image: { data: result.data, type: kind.type, extension: kind.extension } };
}

/** True if `file` has these bytes (or this text) at position `at`. */
function startsWith(file, at, expected) {
  const bytes = Buffer.from(expected);
  return file.subarray(at, at + bytes.length).equals(bytes);
}

/** Puts the parts we keep behind each other, in memory that is taken only once. */
function collectParts(size) {
  const memory = Buffer.alloc(size);
  let used = 0;
  return {
    add(part) {
      part.copy(memory, used);
      used += part.length;
    },
    all: () => memory.subarray(0, used),
  };
}

// --- JPEG ---------------------------------------------------------------------
// A JPEG is a list of parts. Each starts with the byte FF and one byte that says
// what it is (its marker), then its length in two bytes, then its content. After
// a "scan" part comes the picture data itself, until the next marker.

const SCAN = 0xda;
const END = 0xd9;
const SIZE_PARTS = new Set([0xc0, 0xc1, 0xc2]); // width and height, for the kinds browsers can show
const NEEDED_PARTS = new Set([...SIZE_PARTS, SCAN, 0xc4, 0xcc, 0xdb, 0xdd]); // and the tables to decode it

/** Returns { data, width, height }, or null if the file is damaged. */
function cleanJpeg(file) {
  const parts = collectParts(file.length + UPRIGHT_NOTE_SIZE);
  parts.add(file.subarray(0, 2)); // the start marker
  let size = null;
  let hasPicture = false;
  let hasNote = false;
  let at = 2;

  for (let count = 0; count < MAX_PARTS && at + 2 <= file.length; count += 1) {
    if (file[at] !== 0xff) return null;
    const marker = file[at + 1];
    if (marker === 0xff) { // an extra FF is allowed before a marker
      at += 1;
      continue;
    }
    if (marker === END) {
      if (!hasPicture) return null;
      parts.add(file.subarray(at, at + 2));
      // Anything after the end is left out. Some phones put a short video there.
      return { data: parts.all(), ...size };
    }

    if (at + 4 > file.length) return null;
    let next = at + 2 + file.readUInt16BE(at + 2);
    if (next < at + 4 || next > file.length) return null;

    if (SIZE_PARTS.has(marker)) {
      if (size || next < at + 9) return null;
      size = { height: file.readUInt16BE(at + 5), width: file.readUInt16BE(at + 7) };
      if (size.width === 0 || size.height === 0) return null;
    }
    if (marker === SCAN) {
      if (!size) return null;
      const startOfData = next;
      next = endOfPictureData(file, startOfData);
      if (!next || next === startOfData) return null;
      hasPicture = true;
    }

    if (NEEDED_PARTS.has(marker) || isColourPart(file, at, marker)) {
      parts.add(file.subarray(at, next));
    } else if (marker === 0xe1 && startsWith(file, at + 4, 'Exif\0\0') && !hasNote) {
      parts.add(uprightNote(readTurn(file.subarray(at + 10, next))));
      hasNote = true;
    }
    at = next;
  }
  return null; // the file stops before its end marker, so part of it is missing
}

/** Parts that tell the browser how to read the colours. */
function isColourPart(file, at, marker) {
  return (
    (marker === 0xe0 && startsWith(file, at + 4, 'JFIF\0')) ||
    (marker === 0xe2 && startsWith(file, at + 4, 'ICC_PROFILE\0')) ||
    (marker === 0xee && startsWith(file, at + 4, 'Adobe'))
  );
}

/** Finds the next marker after picture data, or returns null if there is none. */
function endOfPictureData(file, start) {
  for (let at = start; at + 1 < file.length; at += 1) {
    if (file[at] !== 0xff) continue;
    const next = file[at + 1];
    // FF 00 is a normal FF in the data. FF D0 to FF D7 only divide it into pieces.
    const isData = next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7);
    if (!isData) return at;
  }
  return null;
}

// A phone often saves a photo lying on its side, with a note that says how to turn
// it. The note is in the same part as the place (the "Exif" part). So we read the
// note, leave the whole part out, and write a new one that holds only the note.
const UPRIGHT_NOTE_SIZE = 36;
const ORIENTATION = 0x0112;

/** Reads the note: 1 (do not turn) to 8. Anything unreadable counts as 1. */
function readTurn(exif) {
  const littleEndian = startsWith(exif, 0, 'II'); // the order of the bytes in each number
  const has = (at, bytes) => at + bytes <= exif.length;
  const read2 = (at) => (littleEndian ? exif.readUInt16LE(at) : exif.readUInt16BE(at));
  const read4 = (at) => (littleEndian ? exif.readUInt32LE(at) : exif.readUInt32BE(at));

  if (!has(4, 4)) return 1;
  const list = read4(4); // where the list of notes starts
  if (!has(list, 2)) return 1;
  const count = read2(list);
  for (let i = 0; i < count; i += 1) {
    const note = list + 2 + i * 12;
    if (!has(note, 12)) return 1;
    if (read2(note) === ORIENTATION) {
      const turn = read2(note + 8);
      return turn >= 1 && turn <= 8 ? turn : 1;
    }
  }
  return 1;
}

/** An Exif part with one note in it: how to turn the picture. */
function uprightNote(turn) {
  const part = Buffer.alloc(UPRIGHT_NOTE_SIZE);
  part.writeUInt16BE(0xffe1, 0); // marker
  part.writeUInt16BE(UPRIGHT_NOTE_SIZE - 2, 2); // length
  part.write('Exif\0\0MM\0*', 4, 'latin1'); // "MM" means: the big byte of a number comes first
  part.writeUInt32BE(8, 14); // the list of notes starts right after this
  part.writeUInt16BE(1, 18); // one note
  part.writeUInt16BE(ORIENTATION, 20);
  part.writeUInt16BE(3, 22); // its value is a two-byte number
  part.writeUInt32BE(1, 24); // and there is one of them
  part.writeUInt16BE(turn, 28);
  return part;
}

// --- PNG ----------------------------------------------------------------------
// A PNG is also a list of parts: length, a name of four letters, the content, and
// a check number (CRC, Cyclic Redundancy Check) that shows if a byte has changed.

const NEEDED_CHUNKS = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', // the picture
  'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'pHYs', // its colours and shape
]);

/** Returns { data, width, height }, or null if the file is damaged. */
function cleanPng(file) {
  const parts = collectParts(file.length);
  parts.add(file.subarray(0, 8)); // the first bytes, the same in every PNG
  let size = null;
  let hasPicture = false;
  let at = 8;

  for (let count = 0; count < MAX_PARTS && at + 12 <= file.length; count += 1) {
    const length = file.readUInt32BE(at);
    const next = at + 12 + length;
    if (next > file.length) return null;
    if (crc32(file.subarray(at + 4, next - 4)) !== file.readUInt32BE(next - 4)) return null;

    const name = file.toString('latin1', at + 4, at + 8);
    if ((name === 'IHDR') !== (size === null)) return null; // must come first, and only once
    if (name === 'IHDR') {
      if (length !== 13) return null;
      size = { width: file.readUInt32BE(at + 8), height: file.readUInt32BE(at + 12) };
      if (size.width === 0 || size.height === 0) return null;
    }
    if (name === 'IDAT' && length > 0) hasPicture = true;
    if (NEEDED_CHUNKS.has(name)) parts.add(file.subarray(at, next));
    if (name === 'IEND') return hasPicture ? { data: parts.all(), ...size } : null;
    at = next;
  }
  return null; // the file stops before its last part, so some of it is missing
}

module.exports = { readImage, MAX_IMAGE_BYTES, NOT_AN_IMAGE, DAMAGED, TOO_MANY_PIXELS };
