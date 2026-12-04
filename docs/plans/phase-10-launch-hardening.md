# Phase 10: Launch hardening (module plan)

Status: **Draft: decisions needed** (2026-12-04). From the production-readiness check (Project Playbook, section 14).
Goal: close the gaps that must be fixed before real users and real money: privacy, account security, admin accountability, resilience of outside calls, and proof that the main flows work and hold up under load.

## Scope
| # | Item | Backend | Frontend | Ops / docs |
|---|---|---|---|---|
| 27 | **Privacy (DPDP Act 2023)** | Consent stored on the account; "delete my account" with a grace period, then personal data removed; retention rules in the nightly cleanup | Privacy policy + terms pages, consent checkbox at sign-up and claim, "accept updated terms" prompt, delete-account flow in profile | Retention table in the docs |
| 3 | **Account protection** | Lock an account after repeated failed logins (per account, on top of the per-IP limit); two-factor login for admin roles; "new sign-in" security email | Lock message, second-step code screen | |
| 6 | **Admin audit log** | `audit_logs` table written in the same transaction as the action (roles, organizers, tournaments, staff, team approval/lock, payments, results reopened, CMS) | "Audit log" page for the superadmin (filters by person, action, date) | |
| 8 | **Timeouts on outside calls** | Explicit timeouts for Razorpay, S3 and SMTP; request id carried into queue jobs | | |
| 9 | **Readiness check** | `/health` (alive) + `/health/ready` (database **and** Redis) | | Caddy / deploy script use readiness |
| 4 | **Dependency safety** | | | Dependabot (npm + GitHub Actions, weekly, grouped minor/patch) and `npm audit --audit-level=high` in CI, both repos |
| 22 | **End-to-end browser tests** | | Playwright tests for the critical flows, run in CI against a real API | |
| 17 | **Load test** | | | k6 scripts for live match page, home feed, tournament list, login; run against staging (not CI) with targets |
| 28, 31 | **Encryption + cost** | | | RDS + S3 encryption at rest, AWS budget alert, in the setup/deployment guides |
| — | Docs fix | `03-coding-standards.md`: remove the two outdated "migrations" lines | | |

Not in this phase (Grow stage): secrets manager, feature flags, cursor pagination, CDN, pre-commit hooks, OpenAPI, multi-language, zero-downtime deploys.

## Proposed details (to confirm)
- **Lockout**: 5 failed passwords in 15 minutes → account locked for 15 minutes, email to the owner ("someone tried to sign in"); a password reset unlocks it. The response never says whether the email exists.
- **Two-factor (admins)**: superadmin and admin sign in with password + a 6-digit code (method to decide). "Remember this device for 30 days".
- **Account deletion**: request → 14-day grace (cancel by signing in) → personal data removed: name becomes "Deleted player", email/phone/photo/bio/date of birth/city cleared, sessions and positions removed. Match events, results and awards stay (tournament history stays correct) but no longer link to a profile. Blocked while the person is a captain of a team in an ongoing tournament or the organizer of an active tournament. Guests can be removed by an admin on request.
- **Consent**: `terms_accepted_at` + `terms_version` on users. Sign-up and guest claim require the checkbox. When the terms version changes, signed-in users see an "accept to continue" screen.
- **Retention** (nightly cleanup): sessions 30 days after expiry, OTPs 7 days, finished invites 90 days, notifications 90 days (as now); audit log 2 years; match logs kept (part of results); payments and receipts 8 years (Indian accounting records); deleted accounts anonymised after the grace period.

## Impact on data already in the repo (checked 2026-12-04)
What the repos insert today:
| Source | What it inserts | Change needed |
|---|---|---|
| `data-scripts/0001–0004` (places SRID, positions, categories, rule book) | Master data | **None**. Already-run scripts are never edited |
| `tests/api/bootstrap.mjs` | Test superadmin + organizer (`*@maidaan.test`), refused in production | **Yes**: set `termsAcceptedAt`/`termsVersion`; the superadmin needs the second login step: the suites read the code from the API log like the other emailed codes (if email codes are chosen) |
| `scripts/createSuperadmin.js` | The real superadmin | **Yes**: record terms acceptance; with an authenticator app, print the setup step |
| `tests/api/*.mjs` (11 suites) | Their own users, tournaments, teams with unique names | **Yes**: sign-up and claim calls send the consent field; superadmin/admin logins do the second step; new suite `10-hardening` |
| `utils/samplePlaces.js` | Development-only stand-in for Google Places (no DB rows until used) | None |
| `tests/api/mocks/mock-services.cjs` | Fake Razorpay + YouTube for tests | None |
| `.env` | Not in git (only `.env.example`) | Add the new settings to `.env.example` |

Existing databases (dev, staging): one new data script, `20261204-0001-terms-acceptance`, marks accounts created before this phase as "terms not yet accepted" so they see the accept screen once (nothing else to backfill: the new columns and tables are added by `db:sync`).

## Tests
Unit: lockout counting and unlock, two-factor step, deletion rules and anonymisation, consent version check, audit entries, retention cleanup. API suite `10-hardening`. Playwright: sign-up → verify → register team → pay (mock) → organizer confirms → live scoring → public page. Browser checks: new pages on desktop and phone, light and dark.
