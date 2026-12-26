# Campus Circle

A small social media app for students: posts with images, a feed, comments, likes, follows and notifications.
CSC3074 Cloud Computing, Final Group Project, Group 8.

- **Backend:** Node.js 24 or later, Express 5, EJS (Embedded JavaScript) templates with Bootstrap
- **Database:** MySQL 8.4 LTS (Amazon RDS, the Relational Database Service, in production). Not 8.0: RDS charges extra "Extended Support" fees for 8.0 since August 2026.
- **Images:** Amazon S3 (Simple Storage Service), private bucket, pre-signed links
- **Settings and secrets:** AWS Systems Manager Parameter Store on EC2 (Elastic Compute Cloud), a local `.env` file on a laptop

## Run it on your laptop

1. Install **Node.js 24 LTS** (Long Term Support), version **24.16 or newer**, **MySQL Community Server 8.4 LTS** and **Git**. On Windows, Node.js 24.0 to 24.15 has a bug that can stop the app without any message.
2. Open MySQL as root and create a database user for the app:
   ```sql
   CREATE USER 'cc_app'@'localhost' IDENTIFIED BY 'pick-a-password';
   GRANT ALL ON campuscircle.* TO 'cc_app'@'localhost';
   GRANT CREATE ON *.* TO 'cc_app'@'localhost';
   ```
3. In this folder:
   ```bash
   npm install
   copy .env.example .env        # macOS/Linux: cp .env.example .env
   ```
   Then edit `.env` and set `DB_PASSWORD` to the password from step 2.
4. Create the tables and load the demo data:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
5. For images, set `S3_BUCKET` and `AWS_PROFILE` in `.env` and sign in with the AWS CLI (Command Line Interface). Without them the app still works, but uploading an image shows a message.
6. Start the app with `npm run dev` (restarts when you save a file), then open <http://localhost:3000> and <http://localhost:3000/health>.

Run the automated tests with `npm test`. They need no database and no AWS account.

Demo logins after seeding (same password for all, printed by `db:seed`):
`admin@campuscircle.test` (admin), `aisha@campuscircle.test`, `ben@campuscircle.test`.

## Project layout

| Path | What it is |
| --- | --- |
| `src/server.js` | Starts the app, opens the database pool, shuts down cleanly on SIGTERM |
| `src/app.js` | Express setup and routes |
| `src/connections.js` | How long idle connections stay open, and closing them when the app stops |
| `src/config.js` | Reads settings from `.env` (laptop) or Parameter Store (EC2) |
| `src/log.js` | Writes the log: one line of JSON (JavaScript Object Notation) for each event, without private data |
| `src/db.js` | MySQL connection pool with a 10-second limit, and transactions that save several changes together; TLS to RDS using `certs/rds-global-bundle.pem` |
| `src/passwords.js` | Hashes and checks passwords with bcrypt |
| `src/middleware/request-log.js` | One log line for each request, and the code that links it to an error page |
| `src/middleware/errors.js` | The error pages |
| `src/middleware/session.js` | Login sessions stored in MySQL, and the clean-up of expired ones |
| `src/middleware/auth.js` | Finds the current user; `requireLogin` and `requireAdmin` |
| `src/middleware/same-origin.js` | Blocks forms sent from other websites |
| `src/page-maker.js` | Makes the HTML of the pages on AWS, and finds each part of a page only once |
| `src/compressed-files.js` | Sends the `.css`, `.js` and `.svg` files compressed with gzip on AWS. They are compressed once, when the app starts |
| `src/file-versions.js` | How long browsers may keep our files, and the versions in the addresses, such as `app.css?v=1a2b3c4d` on AWS. In a page, write `<%= file('/css/app.css') %>`. Give a changed picture a new name, because browsers keep pictures for an hour |
| `src/format-time.js` | Shows saved UTC times in Malaysia time |
| `src/return-to.js` | Addresses of the pages that show posts. Like, Delete and "Keep post" return only to one of these, never to another website |
| `src/permissions.js` | Who may delete a post or comment (its writer and admins), and as which of the two |
| `config/restricted-words.json` | Words that flag a post for the admins. Restart the app after changing it |
| `src/restricted-words.js` | Finds those words in a post, as whole words only |
| `src/storage.js` | Saves and deletes images in S3, with time limits, and signs the links to them |
| `src/image-links.js` | Gives each page the links to its images, and uses a link again for five minutes |
| `src/image-file.js` | Checks that a file is a complete JPEG or PNG, and removes the place and other details from it |
| `src/middleware/upload.js` | Reads a form with an image, up to 5 MB, into memory |
| `src/validation/signup.js` | Rules and messages for the sign-up form |
| `src/validation/post.js` | Rules and messages for the post, comment and bio forms |
| `src/models/users.js` | SQL for the `users` table, including profiles, the username search and the unread count in the navigation |
| `src/models/posts.js` | SQL for the `posts` table, including one page of the feed, of a profile or of the flagged posts, and the like and comment counts |
| `src/models/comments.js` | SQL for the `comments` table |
| `src/models/likes.js` | SQL for the `likes` table |
| `src/models/follows.js` | SQL for the `follows` table |
| `src/models/notifications.js` | SQL for the `notifications` table |
| `src/models/page.js` | Reads one page of a long list, for the feed, profiles and notifications |
| `src/routes/auth.js` | Sign up, log in and log out |
| `src/routes/feed.js` | Welcome page, feed and new posts |
| `src/routes/posts.js` | One post's own page, comments, Like and Unlike |
| `src/routes/profiles.js` | Profile pages, Follow and Unfollow, and editing your own bio |
| `src/routes/avatar.js` | Adding, replacing and removing your own avatar |
| `src/routes/people.js` | Search for people by username |
| `src/routes/notifications.js` | Notifications page and "Mark all as read" |
| `src/routes/delete.js` | The "Are you sure?" page, and deleting a post or comment |
| `src/routes/admin.js` | Admin page: flagged posts and "Keep post" |
| `src/routes/health.js` | `GET /health` for the load balancer |
| `src/views/` | EJS pages; `partials/field.ejs` is one form field, reused by every form |
| `src/public/` | Files sent to the browser as they are: `css/app.css` (all our own styles), `js/like.js` (makes a double-click on Like, Follow, Delete and similar buttons count once), `js/upload.js` (stops a second click while an image is being sent), `js/compose.js` (puts the cursor in the post box after the + button), `js/campus-life.js` (draws the students who walk, the bicycles, the scooters and a dog on the welcome, log in and sign up pages), `js/typing.js` (types the end of the headline on the welcome and log in pages), `js/pass.js` (stops the swing of the student pass on the log in and sign up pages when someone clicks or tabs into it), `js/send-form.js` (sends the log in and sign up forms without loading the page again, so the campus picture does not flash after a mistake), `js/visitor-pages.js` (opens the welcome, log in and sign up pages in front of the same picture, so that it does not flash), `js/welcome.js` (after a log in or a sign up, turns the student pass into the menu of the feed), `js/arrive.js` (lets the posts drop in right after that) and the tab icon |
| `src/public/img/` | The campus pictures, and everything that moves on the welcome, log in and sign up pages: `walkers.webp` (students on foot) and `riders.webp` (bicycles, scooters and a student with a dog). `benches-front.webp` and `walkers-front.webp` are cut from the big picture `campus-scene.webp`, so that people pass behind the benches and the pavilion. If one of these three changes, make all three again |
| `src/public/vendor/` | Copies of Bootstrap 5.3.3 (MIT licence) and the fonts Space Grotesk, Space Mono and Inter (all SIL Open Font License), so pages do not depend on other websites |
| `db/schema.sql` | The 7 tables, indexes and foreign keys |
| `test/` | Automated tests |
| `test-support/` | Pretend versions of S3, MySQL and Parameter Store for them, and small test images |
| `scripts/migrate.js` | Creates the database and applies the schema (safe to re-run) |
| `scripts/seed.js` | Loads demo users, posts, follows and notifications |
| `loadtest/feed.js` | The load test for k6: visitors who read the feed, posts and profiles, and like posts |
| `loadtest/accounts.js` | Adds and removes the test accounts for it, and asks before it changes anything |
| `loadtest/results.js` | Turns the raw data of a test into a table with one line for each minute |
| `loadtest/results.test.js` | Automated tests for that table; `npm test` runs them too |
| `certs/rds-global-bundle.pem` | Amazon's public certificate bundle for verifying RDS TLS (Transport Layer Security) |

## Load test

The load test shows that Auto Scaling adds servers when many people use the app, and removes them afterwards. It uses [k6](https://k6.io), which is a program of its own and not an npm package. The commands below are for PowerShell.

| Size | Time | Visitors | Use |
| --- | --- | --- | --- |
| `check` | 1 minute | 5 | Does everything work? Run this first, every time |
| `measure` | about 6 minutes | you choose | How much can the servers do? 1 minute of slow start, then 5 minutes steady |
| `full` | 1 hour | you choose | From 2 to 4 servers and back: 3 minutes of slow start, 25 steady, 1 to stop, then 30 with 5 visitors |

1. Choose a password of at least 12 characters and add the 20 test accounts. The script shows the database first, and changes nothing until you type `yes`:
   ```powershell
   $env:LOADTEST_PASSWORD = Read-Host "Test password"
   node loadtest/accounts.js add
   ```
2. Start the app, then run the test in a second window. Set the password there too:
   ```powershell
   New-Item -ItemType Directory -Force ..\loadtest-results
   $env:LOADTEST_PASSWORD = Read-Host "Test password"
   k6 run -e SITE=http://localhost:3000 -e SIZE=check --out csv=..\loadtest-results\check.csv.gz loadtest/feed.js
   ```
   For the other sizes add the number of visitors, for example `-e SIZE=measure -e VISITORS=100`. With `-e LOGINS=300` another 300 people per minute log in, look at the feed and log out. Ctrl+C stops a test early, and k6 still shows its summary.
3. Make the table with pages, errors, times and servers for each minute:
   ```powershell
   node loadtest/results.js ..\loadtest-results\check.csv.gz
   ```
4. Remove the test accounts, with their posts and likes:
   ```powershell
   node loadtest/accounts.js remove
   Remove-Item Env:LOADTEST_PASSWORD
   ```

A page counts as good only if its status and its content are right. The test fails if less than 99% of the pages are good, and stops by itself below 90%. In `check`, and in the last 5 steady minutes of `full`, 95% of the pages must also arrive within 1 second.

Reading pages is light work: on AWS one server used only about 25% of its CPU (processor) for 300 visitors. Checking a password is slow on purpose, for safety, so log-ins are what makes the servers busy. That is why the 1-hour test uses both, `-e VISITORS=100 -e LOGINS=300`, like the start of a class. Node.js does its work on one of the two processors of a server, so a server is full at about 50% CPU.

**On AWS** only the servers can reach the database. So add and remove the accounts on one of them, through Session Manager, and run k6 on the laptop with `SITE=http://<load balancer address>`:

```bash
bash
cd /opt/campus-circle
read -rsp "Test password: " LOADTEST_PASSWORD; export LOADTEST_PASSWORD
CONFIG_SOURCE=ssm AWS_REGION=ap-southeast-1 node loadtest/accounts.js add
CONFIG_SOURCE=ssm AWS_REGION=ap-southeast-1 node loadtest/accounts.js remove    # after the last test
```

## Contract with the infrastructure (for the Cloud Architect)

These are the fixed points the network, security groups, IAM (Identity and Access Management) role, launch template and load balancer rely on. Change them only together.

| Item | Value |
| --- | --- |
| Region | `ap-southeast-1` |
| App port | `3000` (`campus-circle-web-sg` allows 3000 from `campus-circle-alb-sg` only) |
| Database port | `3306` (not in Parameter Store; set `DB_PORT` only to override it) |
| Health check | `GET /health` returns HTTP 200 and JSON. It does **not** touch the database. |
| Settings source on EC2 | Environment variable `CONFIG_SOURCE=ssm` |
| Database TLS | On by default when `CONFIG_SOURCE=ssm` |
| Login sessions | Stored in the MySQL table `sessions`, so sticky sessions are not needed |
| Session cookie | `Secure` is off because the load balancer is HTTP only |

**Parameter Store names** (all under `/campuscircle/`, no hyphen). The app reads every one of these at start-up and stops with a clear message if any is missing:

| Name | Type | Example |
| --- | --- | --- |
| `/campuscircle/db/host` | String | RDS endpoint, e.g. `campus-circle-db.xxxx.ap-southeast-1.rds.amazonaws.com` |
| `/campuscircle/db/name` | String | `campuscircle` |
| `/campuscircle/db/user` | String | database user |
| `/campuscircle/db/password` | SecureString | database password |
| `/campuscircle/s3/bucket` | String | `campus-circle-uploads-<account-id>` |
| `/campuscircle/session/secret` | SecureString | long random string for signing login cookies |

**What the instance role must allow the app to do:**

- `ssm:GetParameter` on `arn:aws:ssm:ap-southeast-1:<account-id>:parameter/campuscircle/*`
- `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::<bucket>/*`

**Start-up on an instance** (for the launch template user-data):

```bash
# Amazon Linux 2023 packages: nodejs24, nodejs24-npm, git (the app needs Node.js 24)
cd /opt/campus-circle            # cloned at the tagged release, e.g. v1.0.0
npm ci --omit=dev
CONFIG_SOURCE=ssm AWS_REGION=ap-southeast-1 pm2 start src/server.js --name campus-circle --kill-timeout 11000 --exp-backoff-restart-delay=100
```

`--kill-timeout 11000` gives the app up to 11 seconds to stop. Without it PM2 (Process Manager 2) forces the app to quit after 1.6 seconds, which cuts off requests that are still running, such as an image upload. The app itself gives up after 10 seconds.

`--exp-backoff-restart-delay=100` makes PM2 wait a little longer before each new try if the app keeps stopping. Without it PM2 gives up after about 15 quick restarts, and the app stays off.

**Log files**, for the CloudWatch agent. `~` is the home folder of the Linux user that starts PM2, and `pm2 show campus-circle` prints the full paths:

| File | Content |
| --- | --- |
| `~/.pm2/logs/campus-circle-out.log` | Everything the app logs, one JSON line for each event |
| `~/.pm2/logs/campus-circle-error.log` | Only what Node.js itself prints, for example if a package is missing. Normally empty |

Do not start PM2 with `--time`. It puts a date in front of each line, and CloudWatch then no longer recognises the JSON.

**Loading the schema into RDS:** do this before the first login, which needs the `users` and `sessions` tables. RDS sits in private subnets, so run this from an instance inside the VPC (Virtual Private Cloud), for example through Session Manager:

```bash
CONFIG_SOURCE=ssm npm run db:migrate
CONFIG_SOURCE=ssm SEED_PASSWORD='<choose one>' npm run db:seed
```

## AI use

Parts of this code were drafted with an AI assistant (Claude, by Anthropic) and then reviewed, tested and changed by the team. This is disclosed in the final report as the brief requires.
