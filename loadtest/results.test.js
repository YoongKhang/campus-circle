'use strict';

/** Tests for results.js. `npm test` runs them too. They need no k6 and no website. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { readLines, summarise, report, within95 } = require('./results');

const HEADER = 'metric_name,timestamp,metric_value,method,name,status,extra_tags,metadata';
const START = 1798000020; // a whole minute

const visitors = (second, count) => `vus,${START + second},${count},,,,,`;
const page = (second, ms, { kind = 'feed', server = 'a', answer = 'good', part = 'steady' } = {}) =>
  `page_time,${START + second},${ms},,,,answer=${answer}&page=${kind}&part=${part}&server=${server},`;

/** Writes the lines to a packed file, as k6 does, and returns its name. */
function save(t, lines, { cutOff = 0 } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'loadtest-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = path.join(folder, 'raw.csv.gz');
  const packed = zlib.gzipSync(lines.join('\n'));
  fs.writeFileSync(file, packed.subarray(0, packed.length - cutOff));
  return file;
}

test('counts pages, visitors and servers for each minute', async (t) => {
  const file = save(t, [
    HEADER,
    visitors(-60, 0), // the accounts are still logging in, so this minute is left out
    visitors(1, 3),
    'http_reqs,1798000021,1,GET,feed,200,,', // one of the many lines that do not matter
    page(1, 100),
    page(2, 200, { server: 'b' }),
    page(3, 40, { kind: 'like', server: 'redirect' }),
    visitors(61, 5),
    page(61, 300, { server: 'c' }),
  ]);
  const { minutes } = await summarise(readLines(file));

  assert.equal(minutes.length, 2);
  assert.deepEqual(minutes[0].servers, { a: 1, b: 1 });
  assert.deepEqual(minutes[1].servers, { c: 1 });
  assert.deepEqual(minutes.map((m) => [m.visitors, m.pages, m.likes, m.bad]), [[3, 2, 1, 0], [5, 1, 0, 0]]);
});

test('keeps log-ins apart from pages, and shows them only if there were any', async (t) => {
  const login = (second, ms, { answer = 'good', part = 'steady' } = {}) =>
    `login_time,${START + second},${ms},,,,answer=${answer}&part=${part},`;
  const summary = await summarise(readLines(save(t, [
    HEADER,
    page(1, 100),
    login(2, 900),
    login(3, 900, { answer: 'status-500' }),
    login(4, 400, { part: 'timed' }),
  ])));
  const [minute] = summary.minutes;
  assert.deepEqual([minute.pages, minute.logins, minute.bad], [1, 3, 1]);
  assert.deepEqual(minute.times, [100]); // a slow log-in must not make the pages look slow
  assert.deepEqual(summary.totals, { good: 3, bad: 1, problems: { 'status-500': 1 } });

  const text = report(summary);
  assert.match(text, /Likes {2}Log-ins {2}Not good/);
  assert.match(text, /Log-ins: 3, 95% within 900 ms, in the timed part 400 ms/);
  const without = report(await summarise(readLines(save(t, [HEADER, page(1, 100)]))));
  assert.doesNotMatch(without, /Log-ins/);
});

test('counts every kind of bad answer', async (t) => {
  const file = save(t, [
    HEADER,
    page(1, 100),
    page(2, 100, { answer: 'wrong-page' }),
    page(3, 100, { answer: 'status-502', server: 'none' }),
    page(4, 100, { answer: 'status-502', server: 'none' }),
    page(5, 100, { answer: 'logged-out', kind: 'like', server: 'redirect' }),
  ]);
  const summary = await summarise(readLines(file));
  assert.deepEqual(summary.totals, {
    good: 1,
    bad: 4,
    problems: { 'wrong-page': 1, 'status-502': 2, 'logged-out': 1 },
  });

  const text = report(summary);
  assert.match(text, /Good: 1 of 5 answers \(20\.0%\)/);
  assert.match(text, /No name {2}none: 2 \(50\.0%\)/);
  assert.doesNotMatch(text, /redirect/); // a like does not say which server answered
});

test('pages a second and the timed part look only at the steady part', async (t) => {
  const lines = [HEADER, page(0, 9000, { part: 'start' })];
  for (let second = 10; second < 20; second += 1) {
    const part = second < 15 ? 'steady' : 'timed';
    lines.push(page(second, part === 'timed' ? 100 : 5000, { part }), page(second, 100, { part }));
  }
  lines.push(page(30, 9000, { part: 'afterwards' }));
  const text = report(await summarise(readLines(save(t, lines))));
  assert.match(text, /Steady part: 2\.0 pages a second/);
  assert.match(text, /Timed part: 95% within 100 ms/);
});

test('the 95% time lies between two answers if necessary, as in k6', () => {
  assert.equal(within95([]), null);
  assert.equal(within95([7]), 7);
  assert.equal(within95(Array.from({ length: 101 }, (_, i) => 100 - i)), 95);
  assert.equal(within95([0, 100]), 95);
});

test('a file without its end still gives the part that can be read', async (t) => {
  const lines = [HEADER];
  for (let i = 0; i < 20000; i += 1) lines.push(page(i % 600, i * 7919 % 1000));
  const complaint = t.mock.method(console, 'error', () => {});
  const { totals } = await summarise(readLines(save(t, lines, { cutOff: 2000 })));
  assert.ok(totals.good > 1000 && totals.good < 20000, `read ${totals.good}`);
  assert.match(complaint.mock.calls[0].arguments[0], /not complete/);
});

test('says clearly when the file is missing or is something else', async (t) => {
  await assert.rejects(summarise(readLines('no-such-file.csv.gz')), /no such file/);
  await assert.rejects(summarise(readLines(save(t, ['hello,world']))), /not a CSV/);
});
