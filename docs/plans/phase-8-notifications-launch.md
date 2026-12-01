# Phase 8: Notifications, scale & launch readiness (module plan)

Status: **Done** (8A, 8B, 8C; decisions confirmed 2026-12-01). Part of `plans/implementation-plan.md`.
Goal: in-app and email notifications on a background job queue, Redis caching for the heavy and frequent requests (items left from `plans/review-2026-11-30.md`), then everything needed to launch: PWA, error monitoring, CI and deployment.

## Decisions (confirmed 2026-12-01)
| Topic | Decision |
|---|---|
| Order | **8A → 8B → 8C**, each with its own confirm → build → test → commit round |
| Bell updates | **Instant push with Socket.IO** now (notifications only). Polling the unread count on reconnect/focus stays as the fallback |
| Live scores | Move onto Socket.IO in **8B**, together with the live cache; 10 s polling stays as the fallback |
| New emails | **Schedule changes** (fixtures published, time/ground changed, match cancelled), **awards won**, **new team registration** (to the organizer). Card notices: in-app only. Payments: no email |
| Email opt-out | **Per group** in Account settings (Matches & schedule, Team & registration, Awards), all on by default. Security and invite emails always sent |
| Kick-off reminder | **60 min before**, in-app only, to both squads and the scorers; rescheduled if the time changes, dropped if the match is cancelled |

Phase 8 is large, so it is split into three stages. Each stage gets its own confirm → build → test → commit round.

| Stage | Content |
|---|---|
| **8A** Notifications + job queue | Redis, BullMQ email queue with retries, `notifications` table, bell + notifications page, email preferences |
| **8B** Caching & scale | Live match cache, Redis rate limits, tournament page caches, image URL reuse, faster list paging, Places cache, cleanup jobs, FULLTEXT search |
| **8C** Launch readiness | PWA, error monitoring, CI, extra tests (points, standings, payments, permissions), staging + production deployment |

---

## 8A Notifications + job queue

### Redis and the job queue
- `config/redis.js` (one `ioredis` connection, settings from `REDIS_URL`).
- **BullMQ** queues: `email` (send one email; 5 attempts with exponential backoff; failed jobs kept 7 days) and `notify` (turn one event into notification rows and emails for each recipient).
- Workers start inside the API process by default (`RUN_WORKERS=true`), or as a separate process with `npm run worker` when the app grows.
- **Without `REDIS_URL`** (local dev, unit tests): jobs run straight away in the same process, as today. Production requires Redis.
- All current emails move onto the queue: OTP, password reset, account invite, team invite, staff invite, captain added, team approved/rejected. The request only adds a job, so it no longer waits 1–3 s for Gmail, and a mail-server problem is retried instead of being lost. (OTP stays on the queue too, at the highest priority.)

### Notifications table
`notifications`: `id`, `uuid`, `user_id`, `type` (TINYINT), `title`, `body`, `link` (app path, e.g. `/matches/…`), `data` (JSON: ids for the frontend), `read_at`, `created_at`. Index `(user_id, read_at, id)`. Old rows are removed after 90 days (cleanup job, 8B).

### Events
| Event | Who gets it | In-app | Email |
|---|---|---|---|
| Invited to a squad / as staff / to set up an account | The invitee | ✓ (if they have an account) | ✓ (already sent) |
| Team approved / rejected | Captain | ✓ | ✓ (already sent) |
| Team registration received | Organizer | ✓ | ✓ |
| Payment received / offline payment recorded | Captain, organizer | ✓ | — (you chose no payment email in Phase 4) |
| Squad invite accepted / declined | Captain | ✓ | — |
| Fixtures published for the tournament | Every squad member, captains | ✓ | ✓ |
| A match's time or ground changed, or the match is cancelled | Both squads | ✓ | ✓ |
| Match starting soon (e.g. 60 min before kick-off) | Both squads, scorers | ✓ | — |
| Result declared / result reopened | Both squads | ✓ | — |
| Card notice (red or 2 yellows) | Organizer, scorers, the team's captain | ✓ | — |
| Award won | The player or team captain | ✓ | ✓ |
| Tournament cancelled | Captains, squads, staff | ✓ | ✓ |

### Email preferences
Account settings get a "Email me about…" switch per group (Matches & schedule, Team & registration, Awards). Security and invite emails (OTP, password reset, invites) are always sent.

### API (`/api/v1`)
| Method | Path | What |
|---|---|---|
| GET | `/notifications` | My notifications, newest first, `unreadOnly`, paginated |
| GET | `/notifications/unread-count` | Small and fast (cached), for the bell |
| PATCH | `/notifications/:id/read` | Mark one read |
| POST | `/notifications/read-all` | Mark all read |
| GET / PATCH | `/me/notification-settings` | Email preferences |

### Frontend
- Bell in the header with the unread count, a dropdown of the latest 10, "Mark all as read", and a full `/notifications` page.
- New notifications arrive instantly over **Socket.IO** (`/socket.io`, authenticated with the access token; each user joins a private room `user:<uuid>`; Redis adapter so several servers work). On reconnect or tab focus the app re-reads the unread count, so nothing is missed if the socket drops.
- Email preferences in Account settings.

### Tests
Unit: event → recipient rules, preferences, queue fallback without Redis. E2E: each event creates the right notifications for the right users (and nobody else), read/unread, preferences stop optional emails but never security emails, email retries after a failed send. Browser: bell, dropdown, page, mark read, phone + dark mode.

---

## 8B Caching & scale (from the review)

### 8B decisions (confirmed 2026-12-01)
| Topic | Decision |
|---|---|
| Image links | **Reuse signed links**: the bucket stays private; each image is signed for a fixed 6-hour window, so the same image keeps the same link and browsers can cache it |
| Rate limits | Counters in Redis. Signed-in users **600 / 15 min per user**; visitors **300 / 15 min per IP**; live match updates their own **120 / min per IP**; login / OTP stays **20 / 15 min** |
| Cleanup (nightly) | Expired or revoked sessions: 30 days after expiry. Used or expired OTP codes: 7 days. Expired or used invites: 90 days. Notifications: 90 days. Match logs and payments: kept |
| Live viewers | Visitors may connect **read-only** to public match rooms for instant score updates; only signed-in users get a private notification room. Polling stays as the fallback |

| # | Item | Plan |
|---|---|---|
| H1 | Live polling | Live state of each match cached in Redis, rebuilt after each scorer action; "unchanged" polls cost no database query |
| H2 | Rate limits | Redis-backed counters (shared across servers); the live endpoint gets its own higher limit; logged-in users are limited per user, not per IP |
| M1 | Tournament page | Standings, bracket, leaders, matches cached per tournament and cleared on any change; `Cache-Control` on public GETs |
| H5 | Image URLs | Sign each image URL for a fixed time window so the same image keeps the same URL and browsers can cache it (no CDN needed now) |
| M3 | Tournament list | Count without the joins; "Load more" paging later |
| M6 | Google Places | Autocomplete results cached 24 h per query |
| M8 | Growing tables | Nightly cleanup jobs on the queue: expired refresh tokens, OTPs, invites, old notifications |
| H6 | Text search | FULLTEXT index for tournament name and venue search |

---

## 8C Launch readiness

### 8C decisions (confirmed 2026-12-01)
| Topic | Decision |
|---|---|
| Hosting | **AWS, Mumbai**: one Lightsail/EC2 VM per environment running Docker Compose (API, worker, Redis, Caddy) |
| Web app | Served from the **same VM by Caddy** (automatic HTTPS); Caddy also proxies the API and Socket.IO |
| Domains | Production `maidaanapp.live` + `api.maidaanapp.live`; staging `staging.maidaanapp.live` + `api.staging.maidaanapp.live` |
| Database | Production: **Amazon RDS MySQL 8** (daily automatic backups, point-in-time restore). Staging: MySQL in Docker on its VM, nightly dump to S3 |
| Deploys | **Manual for both**: `./deploy.sh staging` / `./deploy.sh production` on the VM (pull, build, migrate, restart) |
| Error monitoring | **Sentry free tier**, backend and frontend; only user ids are sent (no names, emails, phones, request bodies or cookies) |
| PWA | **Install + offline shell**: installable with the Maidaan icon; opens offline with an "offline" notice; data is never cached, so scores are never stale |
| CI | GitHub Actions in both repos: lint, unit tests, frontend build; backend also runs the API suites against MySQL + Redis (suites move into the repo) |

| Item | Plan |
|---|---|
| PWA | Manifest + icons, install prompt, service worker that caches the app shell (offline page; data stays online-only) |
| Error monitoring | Error tracking for backend and frontend (proposed: Sentry free tier), with user id but no personal data |
| CI | GitHub Actions on every push/PR: lint, unit tests, build; backend API tests against MySQL + Redis services |
| Tests | Extra coverage for points/standings, payments and permissions |
| Deployment | Staging and production. The host is decided at the start of 8C |
| Docs | Deployment guide and runbook (backups, restoring, rotating keys) |


## 8A outcome
- **Backend**: `jobs/queue.js` (BullMQ on Redis; without `REDIS_URL` jobs run in-process), all emails on a retried queue (OTP first), `notifications` table + API, `/me/notification-settings`, Socket.IO with the Redis adapter, `npm run worker`. Events wired in team, squad, staff, payment, fixture, schedule, live, card notice, award and tournament services; schedule/result/tournament events are resolved in the worker (`matchNotification.service`). Kick-off reminder job 60 min before, ignored if the time changed or the match isn't scheduled any more.
- **Frontend**: bell + live toasts, notifications page with email switches (see the frontend `docs/plans/phase-8a-notifications.md`).
- **Tests**: 119 backend unit tests (15 new), 80 frontend (12 new); new API suite 65/65 with Redis and 65/65 without it; the earlier 8 API suites (422 checks) still pass with the queue on; browser checks on desktop and phone (dark).

## 8B outcome
- **Caches** (`cache.service`: Redis, or in-process without it): live state per match (`liveState.service`), standings, leaders, bracket and match lists per tournament version. `cacheInvalidation.service` registers Sequelize hooks on every model that feeds those pages, so any create/update/delete bumps the tournament's version after commit and refreshes a changed match's live state. Public GETs send `Cache-Control: public, max-age=15` (live: 5) to visitors only.
- **Live push**: visitors connect read-only; `match:watch` joins `match:<uuid>` after the same visibility check as the API and gets the current state in the reply; every match change is pushed as `match:update`. The page polls every 60 s while connected (10 s without).
- **Rate limits** in Redis (`rl:` keys), per user / per visitor IP / live per minute, failing open if Redis is down.
- **Image links** signed per 6-hour window with `Cache-Control: private, max-age=21600, immutable`.
- **Search**: FULLTEXT on `tournaments.name` and `places(name, area, city, district)`; all words must match as word prefixes; 1–2 letters fall back to a name prefix. List count without the joins.
- **Places** autocomplete cached 24 h. **Nightly cleanup** (sessions 30 d, OTPs 7 d, invites 90 d, notifications 90 d) as a BullMQ job scheduler (in-process timer without Redis).
- **Tests**: 133 backend unit tests (14 new), 84 frontend (4 new); new API suite 40/40; all 9 earlier suites pass; rate limits checked with tiny limits (429 after the limit, live polls on their own budget); browser: kick-off and goals appear for a logged-out visitor with no polling.

## 8C outcome
- **CI** (`.github/workflows/ci.yml`, both repos): lint, format, unit tests (+ build for the web app); the backend also runs the 10 API suites (`tests/api`, ~520 checks) against MySQL 8, Redis and a moto S3 emulator. Green on GitHub.
- **Sentry**: backend (`instrument.js`, `config/sentry.js`: unexpected 500s and jobs that fail their last retry) and web app (`utils/monitoring.js`, loaded only with a DSN). Only the public user id is sent; bodies, cookies, auth headers, query strings, IPs, invite tokens and console output are stripped. Checked by capturing real reports locally.
- **PWA**: manifest + icons, service worker precaching the app shell (~1 MB, no API data), "new version → Reload" prompt, offline banner, "Couldn't load" states with Try again, Install app button.
- **Tests**: standings (custom points, forfeits, head-to-head, three-way ties, form), permissions (manage/see/score matrix), payments (webhook settle/refund-due/idempotent/forged, who can start a payment). Backend 155 unit tests, web app 87.
- **Deployment** (`Dockerfile` in both repos, `deploy/`): Docker Compose (Caddy web + API proxy with automatic HTTPS, api, worker, Redis, MySQL for staging), `deploy.sh` / `run.sh` / backup + restore scripts, RDS over TLS (`DB_SSL_RDS`), guide and runbook in `docs/07-deployment.md`. Rehearsed end to end on Docker here: deploy (build → migrate → start → health), seed + superadmin via `run.sh`, Caddy headers and SPA routing, WebSocket through Caddy, a push from the worker container reaching a client, dump + restore.
