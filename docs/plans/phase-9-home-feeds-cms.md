# Phase 9: Home feeds & CMS (module plan)

Status: **Done** (decisions confirmed 2026-12-01). Part of `plans/implementation-plan.md`; built on the provisions in `plans/future-feeds-and-cms.md`.
Goal: a home page that shows what's happening near the viewer (live, upcoming and recently finished tournaments, top players) plus admin-managed posters, announcements and sponsored cards with location targeting and scheduling.

## Decisions (confirmed 2026-12-01)
| Topic | Decision |
|---|---|
| Viewer location | **City chooser + optional GPS**. Signed-in players start with their profile city; anyone can pick a city or tap "Use my location"; the choice is remembered on the device. No location = all-India |
| Feed sections | **Live & ongoing**, **Upcoming & open for registration**, **Recently completed** (last 30 days, with the champion), **Players near you / top performers**. Empty sections are hidden |
| Ranking | **Simple rules now**: distance + date + status (live first, soonest / most recent next); players by recent goals, assists and Player of the Match. No view tracking yet |
| CMS access | **Superadmin + admins**: a "Home content" dashboard page |
| Placement | **Posters** in a swipeable banner at the top, **announcements** as a slim strip, **ads** as "Sponsored" cards between feed sections (max 2) |
| Targeting | **All India, or one or more states / districts / cities** |
| Ads | Clearly labelled **"Sponsored"**, open in a new tab (`rel="sponsored noopener"`); **impressions and clicks counted per day**, no personal data |
| Scheduling | **Start / end time (IST), order, on/off** |

## Location
`GET /home?placeId=<place uuid>` or `?latitude=&longitude=`. The server turns either into `{ label, latitude, longitude, city, district, state }`: a place id is looked up in `places`; GPS coordinates use the nearest stored place within 30 km (spatial index) for city / district / state, so targeting works without calling Google. "Near" = venue within **50 km**.

## Feed rules
| Section | Tournaments | Order |
|---|---|---|
| Live & ongoing | Status *Ongoing* | Has a live match now → distance → start date |
| Upcoming | Status *Registration open* | Start date (soonest), then distance; "Registration open" badge while the deadline hasn't passed |
| Recently completed | Status *Completed*, ended in the last 30 days | End date (newest), then distance; champion from awards |
| Players | Verified players with a city | Score from the last 90 days (goal 3, assist 2, POTM 3, appearance 1), top 10 |

With a location, each section shows items **near you**; if there are none nearby it falls back to **all-India** (the section says which). Up to 10 items per section, with "See all" to the tournaments page. The whole response is cached per location for 60 s.

## CMS
`cms_items`: `uuid`, `kind` (1 poster, 2 announcement, 3 ad), `title`, `body`, `image_key`, `cta_label`, link = `target_type` + `target_uuid` (tournament / team / player / match) **or** `external_url` (https only; ads must use one), `advertiser` (ads), `starts_at`, `ends_at` (optional), `sort_order`, `is_active`, created/updated by, timestamps, soft delete (stats stay).
`cms_item_targets`: `item_id`, `scope` (1 state, 2 district, 3 city), `name`, `place_id`. No targets = all India.
`cms_daily_stats`: `item_id`, `day` (IST), `impressions`, `clicks` (unique item + day).

- **Serving**: active, inside its time window, and targeted at the viewer's state / district / city (or all India); ordered by `sort_order`. At most 5 posters, 1 announcement strip (newest first), 2 ads.
- **Counting**: the app reports an ad as seen once it is on screen (`POST /cms/impressions`); clicks go through `GET /cms/:id/click`, which counts and redirects. Counters are kept in Redis and written to `cms_daily_stats` every 5 minutes.
- **Admin page** ("Home content"): list with status (live, scheduled, expired, paused), create / edit (image upload, link: paste a Maidaan page link or an external URL, targets via city search with "this city / its district / its state", schedule, order, on/off), preview, and per-item stats (last 30 days: impressions, clicks, click rate).

## API (`/api/v1`)
| Method | Path | Who |
|---|---|---|
| GET | `/home` | Public: location, CMS items, feed sections |
| GET | `/home/cities` | Public: cities with public tournaments, for the city chooser (no Google calls) |
| POST | `/cms/impressions` | Public: `{ ids: [...] }` (ads) |
| GET | `/cms/:itemId/click` | Public: counts and redirects |
| GET / POST | `/cms/items` | Admins |
| GET / PATCH / DELETE | `/cms/items/:itemId` | Admins |
| GET | `/cms/items/:itemId/stats` | Admins |

## Frontend
New home page: location chip ("Near Kopargaon ▾" → city search, "Use my location", "All India"), poster carousel (swipe, dots, auto-advance, pauses on hover / focus / reduced motion), announcement strip, the four sections as horizontal card rows, Sponsored cards after the first and third sections. Dashboard "Home content" page for admins.

## Tests
Unit: location resolution, section rules and fallbacks, CMS serving (window, targeting, order, limits), link parsing and validation, counters. API suite `09-home-cms`. Browser: home page desktop + phone (dark), location chooser, carousel, sponsored click counting, admin create / schedule / target / stats.

## Outcome
- **Backend**: `feed.service` (location from a city or GPS → nearest stored place, four sections with near / all-India fallback, cached 60 s per location; refreshed at once after CMS changes), `cms.service` (admin CRUD, link checks, targeting, serving limits), `cmsStats.service` (Redis counters flushed every 5 minutes), city chooser endpoint, CMS image uploads for admins only, `idx_tournaments_status_end_date`.
- **Frontend**: new home page and the "Home content" admin page (see the frontend `docs/plans/phase-9-home-feeds-cms.md`).
- **Change from the plan**: visitors pick from **cities that have public tournaments** (`/home/cities`), because the Places search is signed-in only (each call costs Google quota). Signed-in players still start from their profile city; admins target any city through Places search.
- **Tests**: backend 172 unit tests (17 new) and API suite `09-home-cms` (47 checks; all 11 suites pass on a fresh database); frontend 96 tests (9 new); browser checks for the admin flow, the home page on desktop and phone, sponsored click counting and the report.
