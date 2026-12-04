# Setup guide: environment and starting data

Use this guide to bring up a fresh Maidaan environment (local, staging or production) that is ready to use.
Order: **1 database (`db:sync`) → 2 backend `.env` → 3 data scripts (`db:data`) → 4 superadmin → 5 frontend `.env` → 6 checks → 7 first data from the app**.

---

## 1. Database: tables from the models

The **models are the schema** (`models/`): tables, columns, named indexes (unique keys, the FULLTEXT search indexes, the SPATIAL index on `places.location`, the `active_lock` uniques) and foreign keys with their delete rules. Apply them with:
```bash
npm run db:sync
```
It runs `sequelize.sync({ alter: { drop: false } })`: it creates missing tables and adds missing columns and indexes, aligns foreign-key rules, and **never changes or drops an existing column**. A second run does nothing. The app itself never syncs: run this after pulling new code (`deploy.sh` does it on servers).

`npm run db:check` compares the models with the database without changing anything (exit code 1 if they differ). It also lists anything sync won't touch (a nullability change, a column the models no longer have): those need a data script (see `docs/03-coding-standards.md`, "Database changes").

**Existing databases** (built by the old migrations, or by an earlier plain `sync`): just run `npm run db:sync`. It adds the named indexes, sets foreign keys to the models' rules and removes indexes that only duplicate a declared one. Then `npm run db:check` should say the schema matches.

The database must be **MySQL 8** (not MariaDB). MySQL 8 is needed for SRID 4326 points and `utf8mb4_0900_ai_ci`.

A dedicated DB user (recommended over root):
```sql
CREATE USER 'maidaan'@'%' IDENTIFIED BY '<strong password>';
GRANT ALL PRIVILEGES ON maidaan.* TO 'maidaan'@'%';
```

---

## 2. Backend `.env`

Copy `.env.example` to `.env` in the backend root. The server checks every value at start-up and lists anything missing or invalid.

### Required everywhere
| Variable | Example | How to get it |
|---|---|---|
| `NODE_ENV` | `development` / `production` | |
| `PORT` | `5000` | Port the API listens on |
| `APP_URL` | `http://localhost:5173` / `https://maidaanapp.live` | Frontend URL. Used in email links (invites, account setup) |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated frontend origins allowed to call the API |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `127.0.0.1`, `3306`, `maidaan`, `maidaan`, `…` | From step 1 |
| `JWT_ACCESS_SECRET` | 96 hex chars | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Use a different value per environment. Changing it logs everyone out |

### Required in production (optional while developing)
| Variable(s) | What happens when empty in development | Setup |
|---|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Emails (OTP codes, invites) are **printed in the server log** | Gmail: turn on 2-Step Verification for `maidaan.app@gmail.com`, create an **App Password**, then `smtp.gmail.com`, `465`, `true`, the address, the app password |
| `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Photo/logo uploads are switched off | Private bucket in `ap-south-1` + CORS + an IAM user limited to the bucket (see the backend README, "File storage") |
| `GOOGLE_MAPS_API_KEY` | A built-in list of sample Maharashtra places is used | Google Cloud → enable **Places API (New)** → server key restricted to the API server's IP |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Online payment is switched off (offline recording still works) | Razorpay Dashboard → Account & Settings → API keys. Use `rzp_test_…` keys until KYC is done |
| `REDIS_URL` | Emails, notifications and kick-off reminders run inside the API process: no retries, and reminders waiting to fire are lost on a restart | Install Redis 7 (`sudo apt install redis-server`, or a managed Redis such as Upstash / ElastiCache) and set e.g. `redis://127.0.0.1:6379` (`rediss://…` with a password for managed Redis). Required in production |
| `RAZORPAY_WEBHOOK_SECRET` | Payments are confirmed through the browser callback only | Dashboard → Webhooks → URL `https://<api>/api/v1/payments/webhook`, events `payment.captured`, `order.paid`, `payment.failed`. Razorpay can't reach `localhost` |

### Optional (defaults are fine)
| Variable | Default | Notes |
|---|---|---|
| `LOG_LEVEL` | `info` | `debug` while investigating |
| `DB_LOGGING` | `false` | `true` prints SQL |
| `JWT_ACCESS_EXPIRES_IN` / `REFRESH_TOKEN_TTL_DAYS` | `15m` / `30` | Session lengths |
| `COOKIE_SAME_SITE` | `lax` | Use `none` in production when the frontend and API are on different domains (needs HTTPS) |
| `S3_ENDPOINT` | empty | Only for local S3 emulators (MinIO). **Leave empty for AWS** |
| `S3_SIGNED_URL_TTL_SECONDS` | `43200` | Lifetime of image links (max 7 days). The same link is reused for half of it (6 h), so browsers cache images |
| `CONVENIENCE_FEE_PERCENT` | `2.36` | Added to online entry-fee payments |
| `RAZORPAY_API_URL` | empty | Development/test mock only. **Must be empty in production** (start-up fails otherwise) |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX` | 15 min, 300, 20 | Visitors per IP; login/OTP per IP. Counters are in Redis when `REDIS_URL` is set |
| `RATE_LIMIT_USER_MAX` | `600` | Signed-in users, per user per window |
| `LIVE_RATE_LIMIT_PER_MINUTE` | `120` | Live match polls, per IP per minute (their own budget) |
| `DB_SSL_RDS` | `false` | `true` in production: encrypted, verified connection to Amazon RDS |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`, `APP_VERSION` | empty / `NODE_ENV` / `0` / empty | Error monitoring (Sentry, off when empty). `deploy.sh` sets `APP_VERSION` to the git commits |
| `RUN_WORKERS` | `true` | Queue workers run inside the API. Set `false` on the API servers when `npm run worker` runs them as a separate process (needs `REDIS_URL`) |

### Example: local development
```dotenv
NODE_ENV=development
PORT=5000
APP_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=maidaan
DB_USER=maidaan
DB_PASSWORD=<your password>
JWT_ACCESS_SECRET=<generated>
RAZORPAY_KEY_ID=rzp_test_xxxxxxxx
RAZORPAY_KEY_SECRET=<test secret>
REDIS_URL=redis://127.0.0.1:6379
```
Everything else can stay empty locally (`REDIS_URL` too, but then jobs aren't retried and pending reminders are lost on restart).

---

## 3. Data scripts (seed data included)

```bash
npm run db:data
```
Runs every pending file in `data-scripts/` once, in name order, and records it in the `data_scripts` table (`npm run db:data:status` lists them; `-- --dry-run` tries pending ones and rolls back). The first ones:

| Data script | What |
|---|---|
| `20261203-0001-places-location-srid` | `places.location` restricted to SRID 4326 so MySQL uses the spatial index (Sequelize can't declare it) |
| `20261203-0002-positions` | GK Goalkeeper, DEF Defender, MID Midfielder, FWD Forward / Striker |
| `20261203-0003-tournament-categories` | Game formats 5, 6, 7, 8, 9 and 11-a-side; age groups Open, U12, U14, U16, U17, U19, U21, Veterans (35+); Men, Women, Mixed |
| `20261203-0004-rule-book` | 9 starter rules (general, match, discipline, eligibility). Admins edit them in the app (Dashboard → Rule book) |

The seed scripts only add rows that are missing, so they are safe on a database that was seeded before.

Check:
```sql
SELECT COUNT(*) FROM positions;          -- 4
SELECT COUNT(*) FROM game_formats;       -- 6
SELECT COUNT(*) FROM age_groups;         -- 8
SELECT COUNT(*) FROM gender_categories;  -- 3
SELECT COUNT(*) FROM rules;              -- 9 (or what admins have since)
SELECT name, ran_at FROM data_scripts;   -- the scripts that have run
```

**Not seeded on purpose:**
- `places` fill up as people pick locations (Google Places).
- Users, tournaments, teams and payments are created in the app.

---

## 4. Create the superadmin

```bash
npm run create:superadmin
```
It asks for full name, email and password (8+ characters, with a letter and a number). The password is hidden while you type. The account is created as **superadmin**, already verified. Run it once per environment and keep the credentials safe.

---

## 5. Frontend `.env`

In `football-tournament-manager-frontend/`, copy `.env.example` to `.env`:
```dotenv
VITE_API_URL=http://localhost:5000/api/v1
```
This must match the backend `PORT` and include `/api/v1`. For production builds, set it to the public API URL, e.g. `https://api.maidaanapp.live/api/v1`. Vite bakes it in at build time, so rebuild after changing it.

Both `.env` files are git-ignored. Never commit them.

---

## 6. Start and check

```bash
# backend
npm run dev
# frontend (other terminal)
npm run dev
```
| Check | Expected |
|---|---|
| `GET http://localhost:5000/api/v1/health` | `"status":"ok","database":"up"` |
| Server log at start-up | `Realtime ready (Redis adapter)` and `Queue workers started` (without `REDIS_URL`: a warning that jobs run in-process) |
| `GET http://localhost:5000/api/v1/tournament-categories` | The seeded game formats, age groups and genders |
| `GET http://localhost:5000/api/v1/positions` | 4 positions |
| Open `http://localhost:5173`, log in as the superadmin | Dashboard opens |

---

## 7. First data from the app (in this order)

1. **Superadmin → Dashboard → Users → Invite account**: create an **Organizer** (name + email + role). Admins can be created the same way. They get an email (or a server-log link in development) to set their password.
2. **Admin → Tournaments → Create tournament**: name, organizer, city, streaming on/off.
3. **Organizer → the tournament → Details**: format, game format, age group, gender, dates, registration deadline, entry fee, team and squad limits, venue. Then add **Grounds** and pick the **Rule book**. Then **Open registration**.
4. **Players sign up** (email OTP + phone) and choose their positions in their profile.
5. A captain clicks **Register your team** on the tournament page. The organizer approves. For a paid tournament, the captain pays or the organizer records an offline payment. The captain then invites players, and the organizer locks the squad.

---

## 8. Demo data (optional, local or staging only)

Instead of step 7, fill the database with a complete, realistic demo: 21 tournaments in every status and format across 17 cities, about 120 teams, payments, about 140 matches (7 of them live right now, one in every period), streams, awards, notifications and home content. Details: [plans/demo-seed-data.md](./plans/demo-seed-data.md).

```bash
npm run db:seed:demo -- --reset
```

- **It wipes the database** and rebuilds it (`db:sync` + `db:data`), then seeds. It refuses to run with `NODE_ENV=production`, on a database whose name contains `prod`, with `DB_SSL_RDS` set, or on a non-local host unless you add `--allow-remote`.
- Takes a few minutes. `--until <step>` stops after a step (`places`, `accounts`, `tournaments`, `teams`, `payments`, `matches`, `live`, `streams`, `awards`, `notifications`, `account-safety`, `cms`, `login-sheet`).
- **No emails or background jobs run** while seeding, even with SMTP or Redis configured. Notifications are written by the app's own handlers.
- Dates are relative to the moment it runs. **Re-run it shortly before a demo** so live matches are live and "upcoming" is upcoming.
- **Login sheet:** `scripts/demo/output/login-sheet.md` (re-written on every run, not committed). It lists every account with what to look at, links to the live matches and every tournament, and pending invite links that open without logging in. Every account's password is `Demo@1234`, and the emails (`@maidaan.demo`) are fake. The superadmin, admins and organizers sign in in two steps: with SMTP off, the API prints the 6-digit code in its console (`sign-in code is NNNNNN`); tick "remember this device" to skip it for 30 days.
- **Streams** use placeholder YouTube links. Put your own in `scripts/demo/data/streams.js` and re-run to make them play.
- **Home posters** reference images in the admin's upload folder. Without S3 configured they show no image; with S3, upload images under the keys shown in the admin's CMS screen.

---

## Troubleshooting
| Symptom | Fix |
|---|---|
| Start-up prints `Invalid environment configuration` | Fix the listed variables (e.g. `JWT_ACCESS_SECRET` shorter than 32 characters) |
| `ER_NOT_SUPPORTED_AUTH_MODE` / access denied | Check the DB user and password, and that the grant is on `maidaan.*` |
| `Unknown collation utf8mb4_0900_ai_ci` | The server is MariaDB or MySQL 5.x. Use MySQL 8 |
| Browser shows CORS errors | Add the exact frontend origin (scheme + host + port) to `CORS_ORIGINS` |
| Logged out on every refresh in production | Use HTTPS. When the frontend and API are on different domains, set `COOKIE_SAME_SITE=none` |
| No OTP email arrives | Without SMTP the code is in the server log. With Gmail, check the app password and `SMTP_SECURE=true` on port 465 |
| Uploads fail with a CORS error | Add the frontend origin to the S3 bucket CORS config |
| Notifications don't appear instantly | The bell connects over Socket.IO to the API origin, so the proxy must pass WebSocket upgrades for `/socket.io/` (the Caddy setup in `deploy/` does). The app still catches up when the tab regains focus |
| Emails are late or missing with Redis on | Check the worker is running (`Queue workers started` in the log, or `npm run worker`). Failed emails retry 5 times over ~15 minutes; failures are kept 7 days in Redis (`bull:email:failed`) |
| "Online payments are not set up yet" | Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, then restart |


Servers, Docker and deploys: see [07-deployment.md](./07-deployment.md).
