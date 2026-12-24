'use strict';

const { initLog } = require('../src/log');

/** Collects the log lines of one test, as objects, instead of showing them. */
function catchLog(t, source = 'ssm') {
  const lines = [];
  initLog({ source, output: { write: (line) => lines.push(JSON.parse(line)) } });
  t.after(() => initLog({ source: 'ssm' }));
  return lines;
}

module.exports = { catchLog };
