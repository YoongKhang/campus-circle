'use strict';

/**
 * Turns the raw data of a load test into a table with one row per minute.
 *
 *   node loadtest/results.js ../loadtest-results/full.csv.gz
 *
 * It prints the table and saves it next to the raw data as full.txt. k6 cannot make
 * this table itself: it must know the names of the servers before the test, and
 * Auto Scaling starts new ones during it.
 *
 * The raw data of the full run has more than a million lines, so this reads one line
 * at a time and keeps only the few numbers it needs.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');

const STEADY = ['steady', 'timed']; // the two names feed.js uses for the steady part

/** Gives the lines of a file one by one. A name that ends in .gz is unpacked on the way. */
async function* readLines(file) {
  const raw = fs.createReadStream(file);
  const text = file.endsWith('.gz') ? raw.pipe(zlib.createGunzip()) : raw;
  raw.on('error', (err) => text.destroy(err)); // pipe() does not pass on "no such file"
  try {
    yield* readline.createInterface({ input: text, crlfDelay: Infinity });
  } catch (err) {
    // A test that was stopped at once, with Ctrl+C twice, leaves a file without its end.
    if (err.code !== 'Z_BUF_ERROR') throw err;
    console.error('The file is not complete. This is the part that could be read.');
  }
}

/** Adds up the lines. Returns the minutes in order, and the totals of the whole test. */
async function summarise(lines) {
  const minutes = new Map();
  const totals = { good: 0, bad: 0, problems: {} };
  const logins = { times: [], timed: [] };
  const steady = { pages: 0, servers: {}, first: Infinity, last: -Infinity, timed: [] };
  let columns = null;

  for await (const line of lines) {
    if (!columns) {
      const names = line.split(',');
      columns = { time: names.indexOf('timestamp'), value: names.indexOf('metric_value'), tags: names.indexOf('extra_tags') };
      if (columns.time < 0 || columns.value < 0 || columns.tags < 0) {
        throw new Error('This is not a CSV (comma-separated values) file made by k6.');
      }
      continue;
    }
    // k6 writes about ten lines for each page. Only these three kinds matter here.
    const isPage = line.startsWith('page_time,');
    const isLogin = line.startsWith('login_time,');
    if (!isPage && !isLogin && !line.startsWith('vus,')) continue;

    const fields = line.split(',');
    const second = Number(fields[columns.time]);
    const value = Number(fields[columns.value]);
    if (!isPage && !isLogin && value === 0) continue; // no visitors yet: the accounts are still logging in
    const start = Math.floor(second / 60) * 60;
    if (!minutes.has(start)) {
      minutes.set(start, {
        start, visitors: 0, pages: 0, likes: 0, logins: 0, bad: 0, times: [], servers: {},
      });
    }
    const minute = minutes.get(start);

    if (!isPage && !isLogin) {
      minute.visitors = Math.max(minute.visitors, value);
      continue;
    }

    const tags = new URLSearchParams(fields[columns.tags]); // page=feed&server=...&answer=good
    const server = tags.get('server');
    const answer = tags.get('answer');
    const isLike = tags.get('page') === 'like';

    if (answer === 'good') {
      totals.good += 1;
    } else {
      totals.bad += 1;
      totals.problems[answer] = (totals.problems[answer] || 0) + 1;
      minute.bad += 1;
    }

    // A log-in is slow on purpose, so its time is kept apart from the times of the pages.
    if (isLogin) {
      minute.logins += 1;
      logins.times.push(value);
      if (tags.get('part') === 'timed') logins.timed.push(value);
      continue;
    }
    minute.times.push(value);

    // A like is answered with a redirect, which does not say which server sent it.
    if (isLike) minute.likes += 1;
    else {
      minute.pages += 1;
      minute.servers[server] = (minute.servers[server] || 0) + 1;
    }

    if (STEADY.includes(tags.get('part'))) {
      steady.first = Math.min(steady.first, second);
      steady.last = Math.max(steady.last, second);
      if (!isLike) {
        steady.pages += 1;
        steady.servers[server] = (steady.servers[server] || 0) + 1;
      }
      if (tags.get('part') === 'timed') steady.timed.push(value);
    }
  }
  return { minutes: [...minutes.values()].sort((a, b) => a.start - b.start), totals, steady, logins };
}

/**
 * The time within which 95 of 100 answers arrived. The average would hide the slow ones.
 * If that point lies between two answers, take the value in between, as k6 does.
 */
function within95(times) {
  if (times.length === 0) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const place = (sorted.length - 1) * 0.95;
  const below = sorted[Math.floor(place)];
  const above = sorted[Math.ceil(place)];
  return below + (above - below) * (place - Math.floor(place));
}

const ms = (value) => (value === null ? '-' : `${Math.round(value)} ms`);
const percent = (part, all) => (all === 0 ? '-' : `${((part / all) * 100).toFixed(1)}%`);

/** Clock time on this laptop, so that it matches the CloudWatch graphs when they show local time. */
function clock(second) {
  return new Date(second * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function report({ minutes, totals, steady, logins }) {
  // Servers in the order in which they first answered. "none" is not a server.
  const names = [...new Set(minutes.flatMap((minute) => Object.keys(minute.servers)))];
  const servers = names.filter((name) => name !== 'none');
  const columns = [...servers, ...(names.includes('none') ? ['none'] : [])];
  const short = (name) => (name === 'none' ? 'No name' : `S${servers.indexOf(name) + 1}`);

  const hasLogins = logins.times.length > 0; // most tests have none, so they get no column
  const rows = [
    [
      'Time', 'Visitors', 'Pages', 'Likes', ...(hasLogins ? ['Log-ins'] : []), 'Not good',
      '95% within', ...columns.map(short),
    ],
    ...minutes.map((minute) => [
      clock(minute.start), minute.visitors, minute.pages, minute.likes,
      ...(hasLogins ? [minute.logins] : []), minute.bad,
      ms(within95(minute.times)), ...columns.map((name) => minute.servers[name] || 0),
    ]),
  ].map((row) => row.map(String));
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  const lines = rows.map((row) => row.map((cell, i) => cell.padStart(widths[i])).join('  '));

  const all = totals.good + totals.bad;
  lines.push('', `Good: ${totals.good} of ${all} answers (${percent(totals.good, all)})`);
  for (const [answer, count] of Object.entries(totals.problems)) lines.push(`  ${answer}: ${count}`);
  if (steady.pages > 0) {
    const length = steady.last - steady.first + 1; // +1: the first second counts too
    lines.push(`Steady part: ${(steady.pages / length).toFixed(1)} pages a second`);
    if (steady.timed.length > 0) lines.push(`Timed part: 95% within ${ms(within95(steady.timed))}`);
  }
  if (hasLogins) {
    const timed = logins.timed.length > 0 ? `, in the timed part ${ms(within95(logins.timed))}` : '';
    lines.push(`Log-ins: ${logins.times.length}, 95% within ${ms(within95(logins.times))}${timed}`);
  }
  lines.push('', 'Servers, with their pages in the steady part:');
  for (const name of columns) {
    const pages = steady.servers[name] || 0;
    lines.push(`  ${short(name)}  ${name}: ${pages} (${percent(pages, steady.pages)})`);
  }
  return lines.join('\n');
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Add the file with the raw data, for example ../loadtest-results/full.csv.gz');
  const text = report(await summarise(readLines(file)));
  const saved = file.replace(/(\.csv)?(\.gz)?$/, '.txt');
  fs.writeFileSync(saved, `${text}\n`);
  console.log(`${text}\n\nSaved as ${path.resolve(saved)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { readLines, summarise, report, within95 };
