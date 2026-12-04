// Home-page content an admin manages: posters, announcements and sponsored cards, in every state
// (live, scheduled, expired, paused), shown to all of India or targeted to a state, district or
// city, linking to Maidaan pages or (ads) to an advertiser's site.
//
// Per item:
//   kind         POSTER | ANNOUNCEMENT | AD
//   link         a Maidaan page: { tournament: key } | { team: [tournamentKey, index] } |
//                { player: personaKey } | { match: [tournamentKey, matchNumber] };
//                or an external https URL (ads must use one; example.com domains are reserved
//                for examples, so nothing real is advertised)
//   targets      [[scope, cityKey]] with scope STATE | DISTRICT | CITY; none = all of India
//   starts/ends  day offsets (ends: null = no end); paused: true = switched off by the admin
//   poster       image file name in the admin's upload folder (posters need one)
//   stats        ads only: [impressions per day, click rate]

/* prettier-ignore */
const CMS_ITEMS = [
  // ---------- posters (5 shown at a time) ----------
  { kind: "POSTER", title: "Deccan Champions Cup: relive the final", body: "The title-winning night, now on replay.", ctaLabel: "Watch the replay", link: { tournament: "completedRecent" }, starts: -11, ends: 10, poster: "deccan-final.jpg", sortOrder: 1 },
  { kind: "POSTER", title: "Maharashtra Open: semi-final in extra time", body: "Replayed tonight after the washout. Follow it live.", ctaLabel: "Follow live", link: { match: ["ongoingKnockout", 6] }, targets: [["STATE", "pune"]], starts: -1, ends: 2, poster: "maharashtra-open-sf.jpg", sortOrder: 2 },
  { kind: "POSTER", title: "Bengaluru 7s Premier: semi-finals live", body: "Both semis streaming now from Koramangala.", ctaLabel: "Watch now", link: { tournament: "ongoingStreaming" }, targets: [["CITY", "bengaluru"]], starts: -2, ends: 3, poster: "bengaluru-7s.jpg", sortOrder: 3 },
  { kind: "POSTER", title: "Pune Mixed 7s: one slot left", body: "Register your team before the deadline.", ctaLabel: "Register", link: { tournament: "openMixed" }, targets: [["DISTRICT", "pune"]], starts: -6, ends: 4, poster: "pune-mixed-7s.jpg", sortOrder: 4 },
  { kind: "POSTER", title: "Player in form", body: "The forward everyone in Pune is talking about.", ctaLabel: "See profile", link: { player: "player" }, starts: -4, ends: null, poster: "player-in-form.jpg", sortOrder: 5 },
  { kind: "POSTER", title: "Goa Junior League U14 kicks off soon", body: "Young talent from across Goa.", ctaLabel: "View tournament", link: { tournament: "openKids" }, targets: [["STATE", "panaji"]], starts: 3, ends: 20, poster: "goa-junior.jpg", sortOrder: 1 },
  { kind: "POSTER", title: "Mumbai Women's 7s: finals weekend", body: "Two days, six teams, one trophy. Come and watch.", ctaLabel: "View results", link: { tournament: "completedOld" }, targets: [["CITY", "mumbai"]], starts: -95, ends: -62, poster: "mumbai-women-7s.jpg", sortOrder: 1 },
  { kind: "POSTER", title: "Malappuram Sevens: meet the favourites", body: "Paused while the organizer updates the schedule.", ctaLabel: "See team", link: { team: ["ongoingKerala", 0] }, targets: [["DISTRICT", "malappuram"]], starts: -5, ends: 6, paused: true, poster: "malappuram-sevens.jpg", sortOrder: 2 },

  // ---------- announcements (1 shown at a time) ----------
  { kind: "ANNOUNCEMENT", title: "Live scores now update every few seconds", body: "Follow any live match and the score, cards and clock update on their own.", starts: -3, ends: 7, sortOrder: 1 },
  { kind: "ANNOUNCEMENT", title: "Kolkata Veterans Cup: round 5 is tomorrow evening", body: "Check your kick-off time on the fixtures page.", link: { tournament: "ongoingGroups" }, targets: [["CITY", "kolkata"]], starts: -1, ends: 2, sortOrder: 0 },
  { kind: "ANNOUNCEMENT", title: "Planned maintenance on Sunday night", body: "Maidaan was unavailable for about 20 minutes.", starts: -20, ends: -18, sortOrder: 1 },
  { kind: "ANNOUNCEMENT", title: "Coming soon: follow your favourite teams", body: "Get their results and fixtures on your home page.", starts: 5, ends: 30, sortOrder: 1 },

  // ---------- sponsored cards (2 shown at a time) ----------
  { kind: "AD", title: "20% off football boots this week", body: "Firm-ground and turf boots from top brands.", ctaLabel: "Shop now", advertiser: "Studs & Stripes Sports", link: "https://www.example.com/boots?utm_source=maidaan", starts: -30, ends: 15, stats: [900, 0.018], sortOrder: 1 },
  { kind: "AD", title: "Book a 5-a-side turf in Pune", body: "Floodlit turfs in Baner, Kothrud and Wakad from ₹1,200/hour.", ctaLabel: "Book a slot", advertiser: "TurfTime Pune", link: "https://www.example.org/turfs/pune", targets: [["CITY", "pune"], ["CITY", "pcmc"]], starts: -21, ends: null, stats: [420, 0.035], sortOrder: 2 },
  { kind: "AD", title: "Stay hydrated on match day", body: "Electrolyte drink made for footballers.", ctaLabel: "Learn more", advertiser: "Hydra+ Drinks", link: "https://www.example.net/hydra-plus", starts: -25, ends: 20, paused: true, pausedDays: 6, stats: [650, 0.011], sortOrder: 3 },
  { kind: "AD", title: "Monsoon League official ball", body: "The match ball of the season, now at a lower price.", ctaLabel: "Buy now", advertiser: "Goal Line Balls", link: "https://www.example.com/match-ball", targets: [["STATE", "pune"]], starts: -60, ends: -9, stats: [520, 0.014], sortOrder: 4 },
  { kind: "AD", title: "Winter kit sale starts soon", body: "Jerseys, tracksuits and team sets.", ctaLabel: "Get notified", advertiser: "KitBag India", link: "https://www.example.org/winter-kit", starts: 4, ends: 25, sortOrder: 5 },
];

module.exports = { CMS_ITEMS };
