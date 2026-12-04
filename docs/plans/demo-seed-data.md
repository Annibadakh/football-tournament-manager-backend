# Demo & test seed data (plan)

Status: **Done**. Decisions confirmed 2026-12-03. All steps done (1–11, plus the Phase 10 account-safety step added 2026-12-04); run it with `npm run db:seed:demo -- --reset` (see [06-setup-guide.md](../06-setup-guide.md#8-demo-data-optional-local-or-staging-only)).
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
- **Pune cluster** (Pune, Pimpri-Chinchwad 14 km, Talegaon 31 km): "near me" within 50 km has lots to show; Lonavala (54 km) is just outside it.
- **Same state, other districts**: Mumbai, Nagpur, Kolhapur (Maharashtra).
- **Other states** for all-India and targeting: Bengaluru (KA), Kolkata (WB), Panaji/Margao (Goa), Kochi & Malappuram (KL), Delhi, Hyderabad (TG), Shillong (ML), Aizawl (MZ).
- City places + venue places (grounds/turfs) per city.

## Tournaments (the coverage matrix)
Source of truth: `scripts/demo/data/tournaments.js`.
| # | Tournament (city) | Status | Format | Game / age / gender | What it shows |
|---|---|---|---|---|---|
| 1 | Kothrud Monsoon Cup (pune) | Draft | — | — | draft with only the admin's basics: can't open registration yet |
| 2 | Baner Weekend 5s (pune) | Draft | League | 5-a-side, OPEN, MEN | draft with every detail filled: ready to open registration |
| 3 | Pune Mixed 7s Championship (pune) | Registration open | Group + knockout | 7-a-side, OPEN, MIXED | registration open, paid; teams in every status; 1 slot left |
| 4 | Talegaon U19 Knockout Cup (talegaon) | Registration open | Knockout | 7-a-side, U19, MEN | free entry and full (all 8 slots taken) |
| 5 | PCMC Women's 6s League (pcmc) | Registration open | League | 6-a-side, OPEN, WOMEN | registration deadline passed, starts in 3 days |
| 6 | Pune Women's Super League (pune) | Ongoing | League | 5-a-side, OPEN, WOMEN | mid-season league: live, finished, cancelled, walkover, forfeit; points 2/1/0 |
| 7 | Maharashtra Open Knockout (pune) | Ongoing | Knockout | 11-a-side, OPEN, MEN | 11-a-side knockout: semi-final live in extra time; scorers and media both full (2 each) |
| 8 | Bengaluru 7s Premier (bengaluru) | Ongoing | Group + knockout | 7-a-side, OPEN, MIXED | live streaming on: tournament and match streams |
| 9 | Kolkata Veterans Cup (kolkata) | Ongoing | Group league | 6-a-side, VETERANS, MEN | group league only; card notices (red card, 3 yellows) |
| 10 | Pimpri Turf Masters (pcmc) | Ongoing | League | 5-a-side, OPEN, MEN | matches live right now in every period on 4 grounds; the scorer also plays here |
| 11 | Deccan Champions Cup (pune) | Completed | Knockout | 11-a-side, OPEN, MEN | completed 12 days ago: every award, stream replays, in 'recently completed' |
| 12 | Mumbai Women's 7s League (mumbai) | Completed | League | 7-a-side, OPEN, WOMEN | completed 60 days ago: outside the 30-day feed, still on profiles |
| 13 | Nagpur U21 Futsal Cup (nagpur) | Completed | Group + knockout | 5-a-side, U21, MEN | completed group + knockout with group-winner awards |
| 14 | Lonavala Hills 6s (lonavala) | Cancelled | League | 6-a-side, OPEN, MEN | cancelled during registration: paid teams keep their receipts |
| 15 | Kolhapur Knockout Trophy (kolhapur) | Cancelled | Knockout | 7-a-side, OPEN, MEN | cancelled after the first round had been played |
| 16 | Goa Junior League U14 (panaji) | Registration open | League | 5-a-side, U14, MEN | kids' league open for registration in Goa |
| 17 | Malappuram Sevens Festival (malappuram) | Ongoing | Knockout | 7-a-side, OPEN, MEN | ongoing far from Pune (all-India feed) |
| 18 | Salt Lake Corporate League (kolkata) | Completed | League | 6-a-side, OPEN, MIXED | completed 20 days ago in another state |
| 19 | Shillong Hills Cup (shillong) | Registration open | Group league | 9-a-side, OPEN, MEN | just opened, no teams yet |
| 20 | Hyderabad Night League (hyderabad) | Draft | League | 8-a-side, OPEN, MEN | draft half-filled by the organizer (no fee, limits or deadline yet) |
| 21 | Delhi Winter 5s (delhi) | Completed | Group league | 5-a-side, OPEN, MEN | old group league (2 groups, group-winner awards) whose organizer is now blocked |

Every tournament except the bare draft has grounds (1–4), a rule book (the master rules; some drop one and add custom rules), venue details and a contact phone. Staff come with the invite that brought them in.

## Teams, squads, staff, invites
- **Team statuses**: pending approval, rejected (with reason), awaiting payment, confirmed, withdrawn, removed. **Sources**: added by organizer, and requested by a captain (including a captain at the 2-request limit).
- **Squads**: at minimum, at maximum, below minimum; **locked** and unlocked; verified + guest players mixed; jerseys 1–99; captain marked.
- **Member statuses**: invited, active, declined, removed, cancelled.
- **Staff**: scorers and media operators in every status (invited, active, declined, removed); one tournament with both roles **full (2 each)**.
- **Invites**: account setup, team join, staff assign × pending, accepted, expired, revoked, declined.

## Payments
Online paid (Razorpay ids + receipt, 2.36% convenience fee), online started but not paid, online failed at checkout (reason shown, awaiting retry), offline in **cash / UPI / bank transfer / other** (recorded by the organizer, with a reference), free tournaments with none.
**Refund due** follows the app's rule (money that arrives after the team was confirmed another way, withdrew or was removed): a withdrawn team and a removed team that paid late, and a team that paid offline and then also online. Cancelling a tournament doesn't change payments in the app, so the cancelled tournament's paid teams keep their receipts (refunds happen outside the app).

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
1. Framework + places + accounts & profiles: **done** (17 cities in 9 states, 24 grounds; 379 users: 18 personas, 328 pool players, 30 guests, pending + blocked)
2. Tournaments (all rows above) + grounds + rule books + staff: **done** (21 tournaments, 27 grounds, 22 staff with their invites; pending invites use known `demo-invite-NNNN-maidaan` tokens so they open from the login sheet)
3. Teams, squads, invites: **done** (120 teams in all 6 statuses, 969 squad members in all 5 member statuses; team-join, staff and account-setup invites in every status; plans in `scripts/demo/data/teams.js`)
4. Payments: **done** (104 payments: 60 online paid, 36 offline across all 4 modes, 3 started and 2 failed online, 3 refund due; receipts download as PDF)
5. Fixtures + finished results + standings: **done** (139 matches from the app's own fixture generator across 12 tournaments: 96 completed, 2 walkovers, 1 forfeit, 4 cancelled, 36 scheduled; 4 won in extra time, 7 on penalties, 1 tie; 501 goals, 21 own goals, 142 yellows, 11 reds, 32 card notices; one result reopened by an admin and corrected. Every result is played through the live-scoring service, then moved back to its kick-off time. Fewer than the ~300 matches first estimated, because every tournament's team count is fixed and the fixtures follow from it)
6. Live matches, events, logs, card notices: **done** (7 matches live right now, one in every period of the clock: Pimpri Turf Masters on all 4 grounds (1st half, half-time, 2nd half, full time), the Maharashtra Open 2nd semi-final rescheduled by the organizer and in extra time, and both Bengaluru 7s semi-finals in extra time (2nd half, and the break). Pimpri also has 4 results from earlier this evening and its next round kicking off in about 45 minutes. Every time is set from the moment the seed runs, so the app's own clock shows the planned minute. Also fixed for step 5: the seed now runs in UTC like the database (raw updates had shifted backdated times by 5½ h), and match timing uses the game format's default half length)
7. Streams: **done** (16 streams through the app's stream service, by the media operator or the organizer: Bengaluru 7s has the opening ceremony and 3 group matches as replays, both semi-finals live (one with embedding off), and the final and closing show coming up; Deccan Champions Cup has every ceremony and knockout match as a replay. The links are placeholders in `scripts/demo/data/streams.js` (players show "Video unavailable"): paste your own YouTube links there and re-run to make them play. The seed never calls YouTube)
8. Awards: **done** (57 automatic awards from the app's own calculation for the 6 completed tournaments (champion, runner-up, third place, group winners, Golden Boot, most assists, most Player of the Match; ties share), and 9 organizer awards through the award service, picked from the results: Best Goalkeeper from the champions, Fair Play for the team with the fewest cards, youngest player, a defender, and one handed out mid-tournament in Bengaluru 7s. Delhi Winter 5s is now a 6-team group league so group-winner awards exist. Also fixed for step 5: a goal planned for a player who was already sent off now goes to a teammate, so forced draws stay level)
9. Notifications: **done** (about 5,000 in-app notifications, all written by the app's own notification handlers: the notification jobs the app queued during the earlier steps (fixtures, results, card notices, cancellations, the reschedule, the reopened result, awards) are recorded instead of dropped and replayed at the moment they happened; the team side (requests and decisions, captains added, squad and staff invites and answers, payments, kick-off reminders) goes through `notify()` with the app's wording. Older ones mostly read, recent ones mostly unread; nothing older than the 90-day limit. Nothing is emailed)
9b. Account safety (Phase 10, `11-account-safety.js`): **done** (every account that signed up has accepted the current terms (`terms_accepted_at` = when it was verified); guests haven't. New personas: `terms.old@` (joined before consent was recorded: sees the "accept to continue" screen), `locked@` (5 wrong passwords: locked until ~15 minutes after the seed runs, or reset the password), `leaving@` (pending deletion request). The all-rounder cancelled a request, the captain's was rejected by the admin through the app ("you captain teams in running tournaments"), and one pool player's was approved through the app, so a **Deleted player** shows in old squads, goals and results. About 380 audit entries backdated to when each thing happened in the story: accounts created and blocked, tournaments created / edited / opened / started / finished / cancelled, staff invited and removed, teams added, requests reviewed, squads locked, a team removed, offline payments, plus the entries the app wrote itself while seeding (fixtures, walkovers, cancellations, the reopened result) moved back to their real moment. Demo IPs come from the documentation ranges. Also fixed: the cancelled matches' log lines now carry the cancellation time, and accounts are dated from when they were verified ("member since"), not the seed run time)
10. Home content (CMS) + stats (`12-cms.js`): **done** (17 items through the CMS service (its own `CMS_ITEM_CREATED` / `CMS_ITEM_UPDATED` audit entries are moved back to when each item was made or paused): 8 posters, 4 announcements, 5 sponsored cards; live, scheduled, expired and paused; all-India or targeted to a state, district or one or two cities; links to a tournament, team, player and match page, ads to example.com sites; 30 days of daily impression and click stats for the sponsored cards. Poster images are references in the admin's upload folder, since files can't be uploaded without S3)
11. Login sheet + docs (`13-login-sheet.js`): **done** (the last step writes `scripts/demo/output/login-sheet.md` on every run (git-ignored): every account with what to look at, links to the live matches and all 21 tournaments, the Phase 10 accounts (`terms.old@`, `locked@`, `leaving@`), the two-step sign-in note (the API prints the code in its console), and the pending invite links. `06-setup-guide.md` section 8 explains the command, its safety checks and the placeholders)

## Decisions (confirmed 2026-12-03)
| Topic | Decision |
|---|---|
| Method | **Sequelize models + the app's own logic** (fixtures, standings, automatic awards) |
| Volume | **Medium**: ~20 tournaments, ~320 users (pools sized so every age/gender category can fill its squads), ~120 teams, ~140 matches |
| Re-run | **Wipe and rebuild**: `--reset` empties the dev DB, runs `db:sync` + `db:data`, then seeds |
| Location | **Committed** in the backend repo on `version-2` (`scripts/demo/`, `npm run db:seed:demo`) |
