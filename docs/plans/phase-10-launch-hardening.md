# Phase 10: Launch hardening (module plan)

Status: **Decided, in progress** (2026-12-04): backend + API suites done; frontend, CI/ops and docs next. From the production-readiness check (Project Playbook, section 14).
Goal: close the gaps that must be fixed before real users and real money: privacy, account security, admin accountability, resilience of outside calls, and proof that the main flows work and hold up under load.

## Scope
| # | Item | Backend | Frontend | Ops / docs |
|---|---|---|---|---|
| 27 | **Privacy (DPDP Act 2023)** | Consent stored on the account; "delete my account" request decided by an admin, then personal data removed; retention rules in the nightly cleanup | Privacy policy + terms pages, consent checkbox at sign-up and claim, "accept updated terms" prompt, delete-account flow in profile | Retention table in the docs |
| 3 | **Account protection** | Lock an account after repeated failed logins (per account, on top of the per-IP limit); emailed 2-step sign-in for superadmin, admin and organizer; lock email to the owner | Lock message, second-step code screen | |
| 6 | **Admin audit log** | `audit_logs` table written in the same transaction as the action (roles, organizers, tournaments, staff, team approval/lock, payments, results reopened, CMS) | "Audit log" page for the superadmin (filters by person, action, date) | |
| 8 | **Timeouts on outside calls** | Explicit timeouts for Razorpay, S3 and SMTP; request id carried into queue jobs | | |
| 9 | **Readiness check** | `/health` = readiness (database **and** Redis, 503 if either is down); `/health/live` = liveness (process up) | | Docker HEALTHCHECK uses liveness; deploy script and Caddy use readiness |
| 4 | **Dependency safety** | | | Dependabot (npm + GitHub Actions, weekly, grouped minor/patch) and `npm audit --audit-level=high` in CI, both repos |
| 22 | **End-to-end browser tests** | | Playwright tests for the critical flows, run in CI against a real API | |
| 17 | **Load test** | | | k6 scripts for live match page, home feed, tournament list, login; run against staging (not CI) with targets |
| 28, 31 | **Encryption + cost** | | | RDS + S3 encryption at rest, AWS budget alert, in the setup/deployment guides |
| — | Docs fix | `03-coding-standards.md`: remove the two outdated "migrations" lines | | |

Not in this phase (Grow stage): secrets manager, feature flags, cursor pagination, CDN, pre-commit hooks, OpenAPI, multi-language, zero-downtime deploys.

## Decisions (confirmed 2026-12-04)
| Topic | Decision |
|---|---|
| Account lock | 5 wrong passwords within 15 minutes → locked 15 minutes (HTTP 423 `ACCOUNT_LOCKED`), the owner is emailed; a password reset unlocks it. Unknown emails get the same generic 401 |
| 2-step sign-in | **Emailed 6-digit code** for **superadmin, admin and organizer** (members stay one step). Code lasts 10 minutes, the challenge token 10 minutes; "remember this device" for 30 days (httpOnly cookie on web, `deviceToken` in the body for apps). A password reset, password change or "log out everywhere" forgets remembered devices |
| Account deletion | **Request → an admin decides** (no automatic grace period). Admins handle members; only the superadmin handles admins; the superadmin can't be deleted from the app. Approval is refused while the person organizes an active tournament or captains a team in one. Approved: name becomes "Deleted player", email replaced with a dead unique address (the real one is free to sign up again), phone/photo/bio/date of birth/city/positions/notifications/codes/sessions removed; goals, cards, results and awards stay. The person is emailed either way |
| Consent | `terms_accepted_at` + `terms_version` (current version 1). Sign-up and invite account setup require the checkbox; when the version goes up, signed-in users see "accept to continue" (`PUT /me/terms-acceptance`) |
| Legal pages | Privacy policy and terms drafted by Claude, reviewed by the owner before launch |
| Retention | Nightly cleanup: sessions 30 days after expiry, codes 7 days, finished invites 90 days, notifications 90 days, remembered devices once expired, audit log 2 years. Payments and receipts kept 8 years; match logs kept |
| Audit log | `audit_logs`, written in the same transaction as the change where there is one. Superadmin page with filters (person, tournament, action, dates) |
| E2E tests | Playwright, about 6 critical flows in CI: sign-up → verify → team request → pay (mock) → organizer confirms → live scoring → public page; admin 2-step sign-in; account lock |
| Load test | k6 against staging by hand: 500 live-match viewers + 200 browsing, p95 < 300 ms, errors < 1 %, on the 2 GB server |

## Impact on data already in the repo (checked 2026-12-04)
| Source | What it inserts | Change made |
|---|---|---|
| `data-scripts/0001–0004` (places SRID, positions, categories, rule book) | Master data | **None**. Already-run scripts are never edited |
| `tests/api/bootstrap.mjs` | Test superadmin + organizer (`*@maidaan.test`), refused in production | Sets `termsAcceptedAt` / `termsVersion`. Both accounts now sign in in two steps |
| `tests/api/lib/signIn.mjs` (new) | — | Shared sign-in for the suites: does the second step by reading the code from the API log, like the other emailed codes |
| `tests/api/01–09` | Their own users, tournaments, teams | Sign-up and invite account setup send `acceptTerms: true`; logins go through `signIn()`; the guest-setup check now expects 3 missing fields (password, phone, terms) |
| `tests/api/10-hardening.mjs` (new) | Its own members | 45 checks: health, consent, lock, 2-step (web cookie + app token), deletion requests, audit log |
| `scripts/createSuperadmin.js` | The real superadmin | Records terms acceptance; tells you sign-in needs a working email |
| `scripts/demo/` (demo seed) | ~380 demo users, 21 tournaments, … | New step `11-account-safety`: terms for everyone who signed up, `terms.old@` / `locked@` / `leaving@` personas, deletion requests in every status (one completed through the app → "Deleted player"), backdated audit history. Demo admins and organizers read their sign-in code in the API console. Details in `demo-seed-data.md` |
| `utils/samplePlaces.js`, `tests/api/mocks/` | Dev stand-ins | None |
| `.env` | Not in git | New settings go in `.env.example` |

Existing databases (dev, staging): `db:sync` adds the new columns and tables. **No data script needed**: an empty `terms_version` already means "not accepted yet", so existing accounts see the accept screen once after their next sign-in.

## Tests
Unit: lockout counting and unlock, two-factor step, deletion rules and anonymisation, consent version check, audit entries, retention cleanup. API suite `10-hardening`. Playwright: sign-up → verify → register team → pay (mock) → organizer confirms → live scoring → public page. Browser checks: new pages on desktop and phone, light and dark.
