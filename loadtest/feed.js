/**
 * Load test: many visitors read the feed at the same time. Run it with k6, not Node.js:
 *
 *   k6 run -e SITE=http://localhost:3000 -e SIZE=check loadtest/feed.js
 *
 * SITE      the address of the website. There is no default, on purpose.
 * SIZE      check    1 minute with 5 visitors, to see that everything works
 *           measure  6 minutes, to find out how much the servers can handle
 *           full     60 minutes, to show Auto Scaling adding and removing servers
 * VISITORS  how many visitors at the same time. Needed for measure and full.
 * LOGINS    how many people log in per minute, next to the visitors. Without it: none.
 *           Checking a password is the hardest work for a server, so this raises the
 *           processor use without much data, for example at the start of a class.
 *
 * The password comes from the environment variable LOADTEST_PASSWORD. The test
 * accounts must exist: see loadtest/accounts.js.
 *
 * Pages are recognised by their address and by the text of our own test posts,
 * never by layout or CSS classes, so a redesign does not break this script.
 */
import http from 'k6/http';
import { sleep } from 'k6';
import exec from 'k6/execution';
import { Rate, Trend } from 'k6/metrics';

const ACCOUNTS = 20; // the same as in accounts.js
const POSTS_ON_A_PAGE = 20; // PAGE_SIZE in src/models/page.js
const MOST_VISITORS = 300; // protects against a typing mistake such as 1000
const MOST_LOGINS = 600; // per minute
const MOST_WAITING = 10; // log-ins at the same time. If the servers are too slow, k6 starts fewer
const VISITORS_AFTERWARDS = 5;

// Times in seconds. `timed` is the last piece of the steady part, where pages must be
// quick. In the full run they are slow at first, until the new servers have started.
// `measure` overloads the servers on purpose, so it has no time limit.
const SIZES = {
  check: { start: 10, steady: 40, timed: 40, stop: 10, afterwards: 0 },
  measure: { start: 60, steady: 5 * 60, timed: 0, stop: 10, afterwards: 0 },
  full: { start: 3 * 60, steady: 25 * 60, timed: 5 * 60, stop: 60, afterwards: 30 * 60 },
};

// --- Settings from the command line ------------------------------------------

// Only our own laptop and load balancers in Singapore, so that a typing mistake
// cannot send thousands of requests to somebody else's website.
const ALLOWED_SITES = [
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  /^http:\/\/[a-z0-9-]+\.ap-southeast-1\.elb\.amazonaws\.com$/i,
];

const SITE = (__ENV.SITE || '').replace(/\/$/, '');
const PASSWORD = __ENV.LOADTEST_PASSWORD;
const SIZE = __ENV.SIZE || 'check';
const size = SIZES[SIZE];
const VISITORS = Number(__ENV.VISITORS || (SIZE === 'check' ? 5 : 0));
const LOGINS = Number(__ENV.LOGINS || 0);

if (!SITE) throw new Error('No address. Add for example: -e SITE=http://localhost:3000');
if (!ALLOWED_SITES.some((site) => site.test(SITE))) {
  throw new Error('SITE must be http://localhost:3000 or http://<our load balancer>, without a page behind it.');
}
if (!PASSWORD) throw new Error('No password. Set the environment variable LOADTEST_PASSWORD first.');
if (!size) throw new Error(`SIZE must be one of: ${Object.keys(SIZES).join(', ')}`);
if (!Number.isInteger(VISITORS) || VISITORS < 1 || VISITORS > MOST_VISITORS) {
  throw new Error(`Add the number of visitors, from 1 to ${MOST_VISITORS}. For example: -e VISITORS=100`);
}
if (!Number.isInteger(LOGINS) || LOGINS < 0 || LOGINS > MOST_LOGINS) {
  throw new Error(`LOGINS must be a number from 0 to ${MOST_LOGINS}. For example: -e LOGINS=300`);
}

// --- What k6 has to do ---------------------------------------------------------

const seconds = (n) => `${n}s`;

const stages = [
  { duration: seconds(size.start), target: VISITORS },
  { duration: seconds(size.steady), target: VISITORS },
  { duration: seconds(size.stop), target: size.afterwards ? VISITORS_AFTERWARDS : 0 },
];
// A few visitors stay while Auto Scaling removes servers again. They show that
// nobody gets an error or has to log in again.
if (size.afterwards) stages.push({ duration: seconds(size.afterwards), target: VISITORS_AFTERWARDS });

const scenarios = { visitors: { executor: 'ramping-vus', startVUs: 0, stages } };
if (LOGINS > 0) {
  scenarios.logins = {
    executor: 'ramping-arrival-rate',
    exec: 'logIn',
    startRate: 0,
    timeUnit: '1m',
    preAllocatedVUs: MOST_WAITING,
    maxVUs: MOST_WAITING,
    stages: [
      { duration: seconds(size.start), target: LOGINS },
      { duration: seconds(size.steady), target: LOGINS },
      { duration: seconds(size.stop), target: 0 },
    ],
  };
}

const thresholds = {
  good_pages: [
    'rate>=0.99',
    // Stop early if the site is clearly broken. The delay skips the first few pages.
    { threshold: 'rate>=0.90', abortOnFail: true, delayAbortEval: SIZE === 'check' ? '20s' : '1m' },
  ],
};
if (size.timed) thresholds['page_time{part:timed}'] = ['p(95)<1000'];

export const options = {
  scenarios,
  thresholds,
  setupTimeout: '5m', // checking 20 passwords can take more than the usual minute
  systemTags: ['status', 'method', 'name'], // the others only make the raw data larger
};

// Our own measurements. results.js reads the two times with their tags from the raw data.
// A log-in is slow on purpose, so it has its own time and is not counted as a page.
const goodPages = new Rate('good_pages');
const pageTime = new Trend('page_time', true);
const loginTime = new Trend('login_time', true);

// --- Logging in and out ----------------------------------------------------------

/**
 * k6 runs this once, before the first visitor. Checking a password is slow on
 * purpose, so logging in for every page would test bcrypt and not the feed. The
 * accounts log in one after the other, and the visitors share those logins.
 */
export function setup() {
  const cookies = [];
  for (let n = 1; n <= ACCOUNTS; n += 1) {
    const { res, login, cookie } = sendLogin(n);
    if (!cookie) throw new Error(whyNoLogin(res.status, login));
    cookies.push(cookie);
  }
  console.log(`${ACCOUNTS} accounts are logged in. Now the visitors start.`);
  return cookies; // k6 gives this to every visitor, and to teardown()
}

/** Logs in with one of the test accounts. There is a cookie only if that worked. */
function sendLogin(n) {
  const login = `loadtest_${String(n).padStart(2, '0')}`;
  const res = http.post(`${SITE}/login`, { login, password: PASSWORD }, {
    redirects: 0,
    jar: new http.CookieJar(), // an empty one: a visitor who is logged in cannot log in again
    tags: { name: 'login' },
  });
  const [cookie] = Object.values(res.cookies).flat();
  const worked = res.status === 302 && cookie;
  return { res, login, cookie: worked ? `${cookie.name}=${cookie.value}` : null };
}

function sendLogout(cookie) {
  http.post(`${SITE}/logout`, null, { redirects: 0, headers: { cookie }, tags: { name: 'logout' } });
}

function whyNoLogin(status, login) {
  if (status === 0) return `Nothing answers at ${SITE}. Is the address right, and is the app running?`;
  if (status === 401) {
    return `${login} cannot log in. Is LOADTEST_PASSWORD right, and did you run "accounts.js add"?`;
  }
  return `${login} cannot log in: the site answered with status ${status}.`;
}

/** Runs once at the end. Logging out deletes the logins from the database. */
export function teardown(cookies) {
  cookies.forEach(sendLogout);
}

// --- One visitor -------------------------------------------------------------------

// Every visitor has their own copy of this: the posts they saw on their last feed page.
let posts = [];

/** One step of one visitor. k6 repeats it until the test is over. */
export default function (cookies) {
  const cookie = cookies[(exec.vu.idInTest - 1) % cookies.length];
  const choice = Math.random();

  if (posts.length === 0 || choice < 0.65) {
    readFeed(cookie);
  } else {
    const post = posts[Math.floor(Math.random() * posts.length)];
    if (choice < 0.8) {
      open('post', `/posts/${post.id}`, cookie, (html) => html.includes(post.text));
    } else if (choice < 0.92) {
      open('profile', `/u/${post.author}`, cookie, (html) => html.includes(`by ${post.author}.`));
    } else {
      like(post, cookie);
      readFeed(cookie); // the browser goes back to the feed after a like
    }
  }
  sleep(1 + Math.random() * 2); // people look at a page before they click again
}

/** One person who logs in, sees the feed and logs out again. Only used with LOGINS. */
export function logIn() {
  const { res, cookie } = sendLogin(1 + (exec.scenario.iterationInTest % ACCOUNTS));
  goodPages.add(Boolean(cookie));
  loginTime.add(res.timings.duration, { part: partOfTest(), answer: cookie ? 'good' : problem(res) });
  if (!cookie) return;
  readFeed(cookie);
  sendLogout(cookie); // deletes this login from the database
}

function readFeed(cookie) {
  open('feed', '/feed', cookie, (html) => {
    const found = readPosts(html);
    if (found.length !== POSTS_ON_A_PAGE) return false;
    posts = found;
    return true;
  });
}

/**
 * Finds our test posts on a page. Each has a known text and an address for Like or
 * Unlike, and both are on the page in the same order.
 */
function readPosts(html) {
  const once = (list) => [...new Set(list || [])];
  const texts = once(html.match(/Load test post \d\d by loadtest_\d\d\./g));
  const likes = once(html.match(/\/posts\/\d+\/(like|unlike)/g));
  if (texts.length !== likes.length) return [];
  return texts.map((text, i) => ({
    text,
    author: text.match(/loadtest_\d\d/)[0],
    likeAddress: likes[i],
    id: likes[i].match(/\d+/)[0],
  }));
}

/** Opens one page and checks it. "We will be right back" is also a page, so status 200 is not enough. */
function open(page, address, cookie, isRight) {
  const res = http.get(SITE + address, { redirects: 0, headers: { cookie }, tags: { name: page } });
  const html = res.body || '';
  note(page, res, res.status === 200 && isRight(html), serverOf(html));
}

/** Likes the post, or takes the like back: whatever the button on the page would do. */
function like(post, cookie) {
  const res = http.post(SITE + post.likeAddress, { returnTo: '/feed' }, {
    redirects: 0,
    headers: { cookie },
    tags: { name: 'like' },
  });
  // This answer is only a redirect, without a page that could name the server.
  note('like', res, res.status === 302 && res.headers.Location === `/feed#post-${post.id}`, 'redirect');
}

// --- Writing down what happened ------------------------------------------------------

/** The footer of every page says "Served by" and a name. Any tags in between are skipped. */
function serverOf(html) {
  const found = html.match(/Served by(?:\s|<[^>]*>)*([\w.-]+)/);
  return found ? found[1] : 'none'; // for example an error page from the load balancer itself
}

function note(page, res, good, server) {
  goodPages.add(good);
  pageTime.add(res.timings.duration, { page, part: partOfTest(), server, answer: good ? 'good' : problem(res) });
}

function problem(res) {
  if (res.status === 0) return 'no-answer';
  if ((res.headers.Location || '').startsWith('/login')) return 'logged-out';
  return res.status === 200 ? 'wrong-page' : `status-${res.status}`;
}

function partOfTest() {
  const now = (Date.now() - exec.scenario.startTime) / 1000;
  const steadyEnds = size.start + size.steady;
  if (now < size.start) return 'start';
  if (now < steadyEnds - size.timed) return 'steady';
  if (now < steadyEnds) return 'timed';
  return now < steadyEnds + size.stop ? 'stop' : 'afterwards';
}
