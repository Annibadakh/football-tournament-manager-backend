# Demo & test seed data (plan)

Status: **In progress**. Decisions confirmed 2026-12-03. Step 1 done (places + accounts).
Goal: one command fills a **non-production** database with realistic Indian football data that shows **every state, mode and edge case** of Maidaan, for manual testing and demos. It's built and checked **step by step**, one module at a time.

## How it works (proposed)
- `npm run db:seed:demo` runs `scripts/demo/seed.js`. Steps live in `scripts/demo/steps/NN-<name>.js`. It always starts with `--reset` (wipe, `db:sync`, `db:data`); `--until <step>` stops after a step while building.
- **Never in production**: refuses when `NODE_ENV=production`, and when the DB name doesn't look like a dev DB.
- **Not a data script**: `data-scripts/` run on every deploy, so demo data stays out of them.
- **Dates are relative to the day you run it** (e.g. "starts in 5 days", "ended 12 days ago", "kicked off 30 min ago"), so live matches, deadlines and the home feed always look current. Re-run to refresh.
- Real logic is reused where it exists (fixture generation, standings, automatic awards) so the data is consistent with what the app itself would produce.
- All demo logins: `<persona>@maidaan.demo`, one shared password (e.g. `Demo@1234`). A printed **login sheet** at the end lists who to log in as to see what.
- Fake but valid data: Indian names, 10-digit mobile numbers starting 9xxxx (unique), places with real coordinates and a `demo_` Google place id (no Google calls). Images are left empty (no S3 locally).

## Personas (accounts)
| Who | Covers |
|---|---|
| 1 superadmin, 2 admins (one with no tournaments) | Admin areas, CMS, enabling streaming |
| 4 organizers: busy (many tournaments in every status), small (1–2), new (none yet), **blocked** | Organizer dashboards, empty state, blocked login |
| ~140 verified players | Squads; all genders, ages from U12 to veterans (35+), 1–4 positions with a primary, some with no DOB/city/bio, some with email preferences off |
| ~30 guests (unclaimed) | Guest badge; pending / expired / revoked account-setup invites |
| 3 pending-verification sign-ups | "Verify your account to continue" |
| 1 blocked member | Blocked state |
| Staff people | Scorer only, media operator only, **scorer who also plays** in the same tournament |
| Star players | High goals/assists/POTM for profiles and "top performers" |

## Places
- **Pune cluster** (Pune, Pimpri-Chinchwad, Lonavala, ~40 km): "near me" within 50 km has lots to show.
- **Same state, other districts**: Mumbai, Nagpur, Kolhapur (Maharashtra).
- **Other states** for all-India and targeting: Bengaluru (KA), Kolkata (WB), Panaji/Margao (Goa), Kochi & Malappuram (KL), Delhi, Hyderabad (TG), Shillong (ML), Aizawl (MZ).
- City places + venue places (grounds/turfs) per city.

## Tournaments (the coverage matrix)
| # | Status | Format | Game / age / gender | What it shows |
|---|---|---|---|---|
| 1 | Draft | — | partly filled | Admin-created basics only; can't open registration yet |
| 2 | Draft | League | 5-a-side, Open, Men | Complete, ready to open |
| 3 | Registration open | Group + knockout | 7-a-side, Open, Mixed | Paid entry; deadline in 6 days; teams in **every team status**; 1 slot left |
| 4 | Registration open | Knockout | 11-a-side, U17, Men | **Free entry**; **full** (max teams reached) |
| 5 | Registration open | League | 6-a-side, Women | **Deadline passed**, starts in 3 days ("registration closed") |
| 6 | Ongoing | League | 5-a-side, Women | Mid-season: completed, **live**, scheduled, cancelled, walkover, forfeit; custom points (2/1/0) |
| 7 | Ongoing | Knockout | 11-a-side, U19, Men | QF done, SF **live in extra time**, 3rd-place match, "Winner of SF1" placeholders, penalties & tie results |
| 8 | Ongoing | Group + knockout | 7-a-side, Mixed | **Streaming on**: tournament + match streams (scheduled / live / ended, one not embeddable); groups done, knockouts pending |
| 9 | Ongoing | Group league | 9-a-side, Veterans | Group-only standings; card notices (red + 2 yellows), handled and open |
| 10 | Ongoing (today) | League | 8-a-side, U14, Boys | **Matches live right now in every period**: 1st half, half-time, 2nd half, full time, extra time; several grounds at once |
| 11 | Completed (12 days ago) | Knockout | 11-a-side, Open, Men | Full **awards** (champion, runner-up, 3rd, golden boot, assists, POTM, custom); in "recently completed" |
| 12 | Completed (60 days ago) | League | 7-a-side, Women | Old: out of the 30-day feed, still on profiles |
| 13 | Completed | Group + knockout | 5-a-side, U21 | Group winners awards, 2-leg ties |
| 14 | Cancelled (was open) | League | 6-a-side | Paid teams → **refund due** payments; "tournament cancelled" notices |
| 15 | Cancelled (was ongoing) | Knockout | 7-a-side | Some matches played before cancelling |
| 16–20 | mixed | mixed | mixed | Spread across other states for the all-India feed, search and pagination |

Every tournament gets grounds (1–4), a rule book (from the master rules + custom rules), venue details and contact phone where relevant.

## Teams, squads, staff, invites
- **Team statuses**: pending approval, rejected (with reason), awaiting payment, confirmed, withdrawn, removed. **Sources**: added by organizer, and requested by a captain (including a captain at the 2-request limit).
- **Squads**: at minimum, at maximum, below minimum; **locked** and unlocked; verified + guest players mixed; jerseys 1–99; captain marked.
- **Member statuses**: invited, active, declined, removed, cancelled.
- **Staff**: scorers and media operators in every status (invited, active, declined, removed); one tournament with both roles **full (2 each)**.
- **Invites**: account setup, team join, staff assign × pending, accepted, expired, revoked, declined.

## Payments
Online paid (Razorpay ids + receipt), online created but not paid, offline in **cash / UPI / bank transfer / other** (recorded by organizer, with reference), **refund due**, free tournaments with none; convenience fee shown.

## Matches & live data
- **Statuses**: scheduled, live, completed, cancelled, walkover, forfeit.
- **Periods**: not started → each live period → finished.
- **Decided by**: regular time, extra time, penalties, tie.
- **Events**: goals (with/without assist), own goals, yellow, second yellow, red, period markers, **undone (reverted)** events.
- **Match logs** for every action, including a **result reopened** with reason.
- Player of the Match, card notices, rescheduled matches, simultaneous matches on different grounds.

## Streams, awards, notifications, home content
- **Streams**: tournament-level (inauguration, ceremony) and match-level, scheduled / live / ended; one with embedding off.
- **Awards**: every type, automatic and manual, team awards that show on players' profiles.
- **Notifications**: every type for the main demo users, a mix of read and unread.
- **Home content (CMS)**: posters, announcements, ads × **live / scheduled / expired / paused**; targeting all-India / state / district / city; internal links (tournament, team, player, match) and external URLs; 30 days of impression/click stats.

## Build order (one step at a time: write → run → check in the app → commit)
1. Framework + places + accounts & profiles: **done** (17 cities in 9 states, 24 grounds; 322 users: 18 personas, 271 pool players, 30 guests, pending + blocked)
2. Tournaments (all rows above) + grounds + rule books + staff
3. Teams, squads, invites
4. Payments
5. Fixtures + finished results + standings
6. Live matches, events, logs, card notices
7. Streams
8. Awards
9. Notifications
10. Home content (CMS) + stats
11. Login sheet + docs (`06-setup-guide.md`)

## Decisions (confirmed 2026-12-03)
| Topic | Decision |
|---|---|
| Method | **Sequelize models + the app's own logic** (fixtures, standings, automatic awards) |
| Volume | **Medium**: ~20 tournaments, ~320 users (pools sized so every age/gender category can fill its squads), ~120 teams, ~300 matches |
| Re-run | **Wipe and rebuild**: `--reset` empties the dev DB, runs `db:sync` + `db:data`, then seeds |
| Location | **Committed** in the backend repo on `version-2` (`scripts/demo/`, `npm run db:seed:demo`) |
