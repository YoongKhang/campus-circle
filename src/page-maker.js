'use strict';

/**
 * Makes the HTML of the pages on AWS, in place of the function that comes with ejs.
 *
 * A page is built from parts, such as include('partials/post'). ejs keeps the
 * templates in memory, but it still checks the disk every time a page asks for a
 * part: about 100 times for one feed page. So we give each template our own
 * include(), which works out the place of a part once and remembers it.
 */
const ejs = require('ejs');

const places = new Map(); // the file that asks and the name of the part -> the file of the part

/** A name counts from the file that asks: 'icon' is another file in another folder. */
function findPart(name, askingFile) {
  const question = `${askingFile}|${name}`;
  let place = places.get(question);
  if (!place) {
    place = ejs.resolveInclude(name, askingFile);
    places.set(question, place);
  }
  return place;
}

/** `more` are the values that a page gives to one part, such as { icon: 'heart' }. */
function makeHtml(file, values, more) {
  const all = { ...values, ...more };
  // A template uses this include() and not the one of ejs, because the values of a
  // page come first.
  all.include = (name, extra) => makeHtml(findPart(name, file), all, extra);

  let html;
  // ejs calls the function below at once, so html is ready when we return it.
  ejs.renderFile(file, all, { cache: true }, (err, result) => {
    if (err) throw err;
    html = result;
  });
  return html;
}

/** Express calls this for each page. */
function renderPage(file, values, done) {
  let html;
  try {
    html = makeHtml(file, values);
  } catch (err) {
    return done(err);
  }
  done(null, html);
}

module.exports = { renderPage };
