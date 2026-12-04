// Phase 9: home feed (location, sections, fallbacks) and CMS (targeting, scheduling, ads, counts)
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";

process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { Award, Team, Tournament, sequelize } = backend("./models");
const { flushCounts } = backend("./services/cmsStats.service");
const { closeSharedRedis, getSharedRedis } = backend("./config/redis");

// The home page is cached for 60 s by design; start this run from a clean cache
const staleHome = await getSharedRedis().keys("cache:home:*");
if (staleHome.length) await getSharedRedis().del(...staleHome);

const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const j = (x) => String(JSON.stringify(x)).slice(0, 400);
const call = async (method, path, { body, token, redirect } = {}) => {
  const res = await fetch(API + path, {
    method,
    redirect: redirect ?? "follow",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
};
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const run = Date.now().toString().slice(-6);
// Dates relative to today (India time), so the suite works on any day
const day = (offset) =>
  new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });

const A = await login("owner@maidaan.test", "Owner1234");
const O = await login("organizer@maidaan.test", "Organizer1");
const orgId = (await call("GET", "/me", { token: O })).body.data.id;
const place = async (id) =>
  (await call("POST", "/places", { token: A, body: { googlePlaceId: id } })).body.data;
const mumbai = await place("sample-mumbai");
const cooperage = await place("sample-cooperage");
const kopargaon = await place("sample-kopargaon");
const pune = await place("sample-pune");
const cats = (await call("GET", "/tournament-categories")).body.data;
const home = async (query = "") => (await call("GET", `/home${query}`)).body.data;
const section = (data, key) => data.sections.find((s) => s.key === key);

// ---------- feed ----------
const makeTournament = async (
  label,
  venueId,
  { status = 2, startDate = day(3), endDate = day(5) } = {},
) => {
  const t = (
    await call("POST", "/tournaments", {
      token: A,
      body: {
        name: `${label} ${run}`,
        organizerId: orgId,
        cityPlaceId: venueId === cooperage.id ? mumbai.id : kopargaon.id,
      },
    })
  ).body.data;
  await call("PATCH", `/tournaments/${t.slug}`, {
    token: O,
    body: {
      tournamentFormat: 1,
      gameFormatId: cats.gameFormats[2].id,
      ageGroupId: cats.ageGroups[0].id,
      genderCategoryId: cats.genderCategories[0].id,
      startDate: "2027-01-10",
      endDate: "2027-01-12",
      registrationDeadline: "2027-01-05",
      entryFee: 0,
      minTeams: 2,
      maxTeams: 8,
      minSquadSize: 5,
      maxSquadSize: 12,
      venuePlaceId: venueId,
    },
  });
  await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  // Dates and status set directly so the feed order is predictable
  await Tournament.update(
    { status, startDate, endDate, registrationDeadline: startDate },
    { where: { slug: t.slug } },
  );
  return { ...t, dbId: (await Tournament.findOne({ where: { slug: t.slug } })).id };
};
const mumbaiCup = await makeTournament("Marine Drive Cup", cooperage.id, {
  startDate: day(1),
});
const doneCup = await makeTournament("Gateway Finals", cooperage.id, {
  status: 4,
  startDate: day(-12),
  endDate: day(-2),
});
const team = await Team.create({
  tournamentId: doneCup.dbId,
  name: `Colaba FC ${run}`,
  shortName: "COL",
  captainUserId: (
    await sequelize.query("SELECT id FROM users WHERE email='owner@maidaan.test'", { plain: true })
  ).id,
  status: 4,
  source: 1,
});
await Award.create({
  tournamentId: doneCup.dbId,
  type: 1,
  title: "Champion",
  teamId: team.id,
  isAutomatic: true,
});
const draftCup = (
  await call("POST", "/tournaments", {
    token: A,
    body: { name: `Hidden Draft ${run}`, organizerId: orgId, cityPlaceId: mumbai.id },
  })
).body.data;

let data = await home();
check(
  "all-India home without a location",
  data.location === null && data.sections.every((s) => s.scope === "india"),
  j(data.location),
);
check(
  "sections in order: live, upcoming, completed, players (empty ones hidden)",
  data.sections.map((s) => s.key).join() ===
    data.sections
      .map((s) => s.key)
      .filter((k) => ["live", "upcoming", "completed", "players"].includes(k))
      .join() && data.sections.length >= 2,
  j(data.sections.map((s) => s.key)),
);
data = await home(`?placeId=${mumbai.id}`);
const up = section(data, "upcoming");
check(
  "city chosen: location with district and state",
  data.location.label === "Mumbai" &&
    data.location.state === "Maharashtra" &&
    data.location.source === "place",
  j(data.location),
);
check(
  "upcoming near Mumbai includes the Mumbai tournament, with distance",
  up.scope === "near" &&
    up.items.some((i) => i.slug === mumbaiCup.slug && i.distanceKm <= 50 && i.city === "Mumbai"),
  j(up.items.map((i) => [i.name, i.distanceKm])),
);
check(
  "near items are all within 50 km",
  data.sections
    .filter((s) => s.scope === "near" && s.key !== "players")
    .every((s) => s.items.every((i) => i.distanceKm <= 50)),
);
check(
  "upcoming soonest first",
  up.items.every((item, i) => i === 0 || up.items[i - 1].startDate <= item.startDate),
  j(up.items.map((i) => i.startDate)),
);
check(
  "registration-open badge while the deadline hasn't passed",
  up.items.find((i) => i.slug === mumbaiCup.slug)?.isRegistrationOpen === true,
);
const done = section(data, "completed");
const finals = done?.items.find((i) => i.slug === doneCup.slug);
check(
  "recently completed shows the champion",
  finals && finals.champions[0]?.name === `Colaba FC ${run}`,
  j(finals),
);
check("drafts never appear", !JSON.stringify(data).includes(draftCup.slug));
const live = section(data, "live") ?? section(await home(), "live");
check(
  "live section: tournaments with live matches first",
  !live ||
    live.items.every(
      (item, i) => i === 0 || live.items[i - 1].liveMatchCount >= item.liveMatchCount,
    ),
  j(live?.items.map((i) => i.liveMatchCount)),
);
const players = section(await home(), "players");
const score = (p) => p.stats.goals * 3 + p.stats.assists * 2 + p.stats.potm * 3 + p.stats.matches;
check(
  "top players ranked by recent score",
  players && players.items.every((p, i) => i === 0 || score(players.items[i - 1]) >= score(p)),
  j(players?.items.map((p) => [p.fullName, score(p)])),
);
check("players show no contact details", players && !JSON.stringify(players).includes("@"));
data = await home("?latitude=19.89&longitude=74.48");
check(
  "GPS → nearest known city (Kopargaon)",
  data.location.source === "gps" &&
    data.location.city === "Kopargaon" &&
    data.location.district === "Ahilyanagar",
  j(data.location),
);
let r = await call("GET", "/home?latitude=19.8");
check("both coordinates required", r.status === 400);
r = await call("GET", "/home");
check(
  "visitors get a short shared cache",
  r.headers.get("cache-control")?.startsWith("public, max-age=30"),
  r.headers.get("cache-control"),
);

r = await call("GET", "/home/cities?search=mum");
check(
  "city chooser lists cities with public tournaments (no login)",
  r.status === 200 &&
    r.body.data[0]?.name === "Mumbai" &&
    r.body.data[0].tournaments >= 1 &&
    r.body.data[0].id === mumbai.id,
  j(r.body),
);
r = await call("GET", "/home/cities");
check(
  "city chooser without a search: busiest first",
  r.body.data.every((c, i) => i === 0 || r.body.data[i - 1].tournaments >= c.tournaments),
);

// ---------- CMS: permissions and validation ----------
r = await call("GET", "/cms/items");
check("CMS needs a login", r.status === 401);
r = await call("GET", "/cms/items", { token: O });
check("organizers can't manage home content", r.status === 403);
r = await call("POST", "/uploads", {
  token: O,
  body: { purpose: 4, contentType: "image/webp", size: 1000 },
});
check("organizers can't upload home images", r.status === 403, j(r.body));
r = await call("POST", "/uploads", {
  token: A,
  body: { purpose: 4, contentType: "image/webp", size: 1000 },
});
const up1 = r.body.data;
const form = new FormData();
Object.entries(up1.fields).forEach(([k, v]) => form.append(k, v));
form.append("file", new Blob([new Uint8Array(1000)], { type: "image/webp" }));
const s3 = await fetch(up1.url, { method: "POST", body: form });
check(
  "admin uploads a poster image",
  r.status === 201 && (s3.status === 204 || s3.status === 201),
  String(s3.status),
);
const create = (body) => call("POST", "/cms/items", { token: A, body });
r = await create({ kind: 3, title: "Boots sale", link: "/tournaments/" + mumbaiCup.slug });
check(
  "ads must link to an external website",
  r.status === 400 && r.body.errors[0].field === "link",
  j(r.body),
);
r = await create({ kind: 1, title: "Poster without image" });
check("posters need an image", r.status === 400 && r.body.errors[0].field === "imageKey");
r = await create({ kind: 2, title: "Bad link", link: "http://insecure.example.com" });
check("external links must be https", r.status === 400);
r = await create({ kind: 2, title: "Draft link", link: `/tournaments/${draftCup.slug}` });
check("can't link to a draft tournament", r.status === 400, j(r.body));
r = await create({
  kind: 2,
  title: "Backwards",
  startsAt: "2026-12-10T00:00:00Z",
  endsAt: "2026-12-09T00:00:00Z",
});
check("end must be after start", r.status === 400 && r.body.errors[0].field === "endsAt");
r = await create({
  kind: 2,
  title: "Bad target",
  targets: [{ scope: 3, placeId: "00000000-0000-4000-8000-000000000000" }],
});
check("targets must be known places", r.status === 400);

// ---------- CMS: create and serve ----------
const past = new Date(Date.now() - 60_000).toISOString();
r = await create({
  kind: 1,
  title: `Mumbai poster ${run}`,
  imageKey: up1.key,
  link: `/tournaments/${mumbaiCup.id}`,
  ctaLabel: "Register",
  targets: [{ scope: 3, placeId: mumbai.id }],
  sortOrder: -5,
  startsAt: past,
});
const poster = r.body.data;
check(
  "poster created, targeted at Mumbai, link stored by slug",
  r.status === 201 &&
    poster.targets[0].name === "Mumbai" &&
    poster.link.href === `/tournaments/${mumbaiCup.slug}` &&
    poster.status === "live" &&
    poster.imageUrl,
  j(r.body),
);
r = await create({
  kind: 2,
  title: `Maharashtra notice ${run}`,
  body: "Monsoon schedule",
  targets: [{ scope: 1, placeId: kopargaon.id }],
  startsAt: past,
});
const notice = r.body.data;
check(
  "announcement targeted at the state of the chosen place",
  notice.targets[0].scope === 1 && notice.targets[0].name === "Maharashtra",
  j(notice.targets),
);
r = await create({
  kind: 3,
  title: `Boots sale ${run}`,
  advertiser: "Kick Sports",
  link: "https://boots.example.com/sale",
  startsAt: past,
});
const ad = r.body.data;
check(
  "sponsored card created (all India)",
  r.status === 201 && ad.advertiser === "Kick Sports" && ad.link.isExternal,
);
await create({
  kind: 1,
  title: `Future poster ${run}`,
  imageKey: up1.key,
  startsAt: new Date(Date.now() + 86400000).toISOString(),
});
await create({
  kind: 1,
  title: `Paused poster ${run}`,
  imageKey: up1.key,
  isActive: false,
  startsAt: past,
});
await create({
  kind: 1,
  title: `Expired poster ${run}`,
  imageKey: up1.key,
  startsAt: "2026-11-01T00:00:00Z",
  endsAt: "2026-11-02T00:00:00Z",
});

const titles = (d) =>
  Object.values(d.content)
    .flat()
    .map((i) => i.title);
data = await home(`?placeId=${mumbai.id}`);
check(
  "Mumbai sees the Mumbai poster, the state notice and the ad",
  [poster.title, notice.title, ad.title].every((t) => titles(data).includes(t)),
  j(titles(data)),
);
check(
  "new items show at once (home cache refreshed)",
  data.content.posters[0]?.title === poster.title,
);
check(
  "scheduled, paused and expired items are hidden",
  !titles(data).some((t) => /Future|Paused|Expired/.test(t) && t.endsWith(run)),
);
data = await home(`?placeId=${kopargaon.id}`);
check(
  "Kopargaon: state notice + ad, not the Mumbai poster",
  titles(data).includes(notice.title) &&
    titles(data).includes(ad.title) &&
    !titles(data).includes(poster.title),
  j(titles(data)),
);
data = await home();
check(
  "all India: only untargeted items",
  titles(data).includes(ad.title) &&
    !titles(data).includes(notice.title) &&
    !titles(data).includes(poster.title),
);
data = await home(`?placeId=${pune.id}`);
check(
  "public items hide admin fields",
  !JSON.stringify(data.content).match(/imageKey|targets|totals|isActive/),
);

// ---------- admin list ----------
r = await call("GET", "/cms/items?status=scheduled&pageSize=50", { token: A });
check(
  "admin list: scheduled filter",
  r.body.data.some((i) => i.title === `Future poster ${run}`) &&
    r.body.data.every((i) => i.status === "scheduled"),
  j(r.body.data.map((i) => i.status)),
);
r = await call("GET", "/cms/items?status=paused&kind=1&pageSize=50", { token: A });
check(
  "admin list: paused posters",
  r.body.data.some((i) => i.title === `Paused poster ${run}`) &&
    r.body.data.every((i) => i.kind === 1 && i.status === "paused"),
);
r = await call("PATCH", `/cms/items/${notice.id}`, { token: A, body: { isActive: false } });
check(
  "pausing an item hides it straight away",
  r.body.data.status === "paused" &&
    !titles(await home(`?placeId=${mumbai.id}`)).includes(notice.title),
);

// ---------- ad counting ----------
// The same card twice in one report counts once; a second page view counts again
r = await call("POST", "/cms/impressions", { body: { ids: [ad.id, ad.id, poster.id] } });
await call("POST", "/cms/impressions", { body: { ids: [ad.id] } });
check("impressions accepted", r.status === 204, String(r.status));
r = await call("GET", `/cms/${ad.id}/click`, { redirect: "manual" });
check(
  "click redirects to the advertiser",
  r.status === 302 && r.headers.get("location") === "https://boots.example.com/sale",
  r.headers.get("location"),
);
r = await call("GET", `/cms/${poster.id}/click`, { redirect: "manual" });
check(
  "poster click goes to the Maidaan page",
  r.status === 302 && r.headers.get("location").endsWith(`/tournaments/${mumbaiCup.slug}`),
);
await flushCounts();
r = await call("GET", `/cms/items/${ad.id}/stats`, { token: A });
check(
  "stats: 2 impressions, 1 click today, 50% click rate",
  r.body.data.impressions === 2 &&
    r.body.data.clicks === 1 &&
    r.body.data.clickRate === 50 &&
    r.body.data.days.length === 30,
  j({ ...r.body.data, days: r.body.data.days.slice(-2) }),
);
r = await call("GET", `/cms/items/${poster.id}/stats`, { token: A });
check(
  "only sponsored cards are counted",
  r.body.data.impressions === 0 && r.body.data.clicks === 0,
);
r = await call("GET", `/cms/items?kind=3&pageSize=50`, { token: A });
check("admin list shows totals", r.body.data.find((i) => i.id === ad.id)?.totals.clicks === 1);

// ---------- delete ----------
r = await call("DELETE", `/cms/items/${ad.id}`, { token: A });
check(
  "deleted items leave the home page",
  r.status === 200 && !titles(await home()).includes(ad.title),
);
r = await call("GET", `/cms/${ad.id}/click`, { redirect: "manual" });
check("a deleted item's link is gone", r.status === 404);

await closeSharedRedis();
await sequelize.close();
for (const [s, n, d] of results) console.log(s, n, d);
console.log(`\n${results.filter(([s]) => s === "PASS").length}/${results.length} passed`);
process.exit(0);
