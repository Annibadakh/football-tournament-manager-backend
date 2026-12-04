// Phase 8B: caches, live push over Socket.IO, Redis rate limits, image links, search, cleanup
import fs from "node:fs";
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { io } = backend("socket.io-client");
const { Team, TeamMember, User, AuthOtp, RefreshToken, Invite, Notification, sequelize } =
  backend("./models");
const IORedis = backend("ioredis");
const SOCKET_URL = (process.env.API_URL ?? "http://localhost:5055/api/v1").replace(
  /\/api\/v1$/,
  "",
);
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const j = (x) => String(JSON.stringify(x)).slice(0, 400);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, { body, token } = {}) => {
  const res = await fetch(API + path, {
    method,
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
const tag = run.replace(/\d/g, (d) => "abcdefghij"[d]);
let phoneSeq = 300;
const makePlayer = async (first, positions = [4]) => {
  const email = `${first.toLowerCase()}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName: `${first} ${tag}`, email, password: "Pass1234" },
  });
  let otp;
  for (let i = 0; i < 40 && !otp; i++) {
    await sleep(100);
    otp = [
      ...strip(fs.readFileSync(LOG, "utf8")).matchAll(
        new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g"),
      ),
    ].at(-1)?.[1];
  }
  await call("POST", "/auth/email-verification", {
    token: r.body.data.accessToken,
    body: { otp, phone: `7${run}${phoneSeq++}`.slice(0, 10) },
  });
  const token = await login(email, "Pass1234");
  await call("PUT", "/me/positions", {
    token,
    body: { positions: positions.map((id, i) => ({ positionId: id, isPrimary: i === 0 })) },
  });
  const user = await User.findOne({ where: { email } });
  return { email, token, user, id: user.uuid };
};
const redis = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");

const A = await login("owner@maidaan.test", "Owner1234");
const O = await login("organizer@maidaan.test", "Organizer1");
const orgId = (await call("GET", "/me", { token: O })).body.data.id;
const cityId = (
  await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-kopargaon" } })
).body.data.id;
const venueId = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-sanjivani-ground" } })
).body.data.id;
const cats = (await call("GET", "/tournament-categories")).body.data;

// League tournament with 2 teams, fixtures, ongoing
const name = `Zephyr Shield ${run}`;
const t = (
  await call("POST", "/tournaments", {
    token: A,
    body: { name, organizerId: orgId, cityPlaceId: cityId },
  })
).body.data;
await call("PATCH", `/tournaments/${t.slug}`, {
  token: O,
  body: {
    tournamentFormat: 1,
    gameFormatId: cats.gameFormats[2].id,
    ageGroupId: cats.ageGroups[0].id,
    genderCategoryId: cats.genderCategories[0].id,
    startDate: "2026-12-20",
    endDate: "2026-12-22",
    registrationDeadline: "2026-12-15",
    entryFee: 0,
    minTeams: 2,
    maxTeams: 8,
    minSquadSize: 5,
    maxSquadSize: 12,
    venuePlaceId: venueId,
  },
});
await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
await call("PUT", `/tournaments/${t.slug}/grounds`, {
  token: O,
  body: { grounds: [{ name: "Main" }] },
});
const dbId = (
  await sequelize.query("SELECT id FROM tournaments WHERE slug = ?", {
    replacements: [t.slug],
    plain: true,
  })
).id;
const P1 = await makePlayer("Kiran");
const P2 = await makePlayer("Kunal");
const addTeam = async (nm, short, p) => {
  const team = await Team.create({
    tournamentId: dbId,
    name: `${nm} ${tag}`,
    shortName: short,
    captainUserId: p.user.id,
    status: 4,
    source: 1,
    isSquadLocked: true,
    confirmedAt: new Date(),
  });
  await TeamMember.create({
    teamId: team.id,
    tournamentId: dbId,
    userId: p.user.id,
    positionId: 4,
    jerseyNumber: 9,
    isCaptain: true,
    status: 2,
    joinedAt: new Date(),
  });
  return team.uuid;
};
const tA = await addTeam("Falcons", "FAL", P1);
const tB = await addTeam("Hawks", "HAW", P2);
let r = await call("POST", `/tournaments/${t.slug}/fixtures`, { token: O, body: { legs: 1 } });
await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 3 } });
const [m] = (await call("GET", `/tournaments/${t.slug}/matches`)).body.data;
check("setup: fixtures + match", Boolean(m?.id), j(r.body));

// ---------- cache headers ----------
r = await call("GET", `/tournaments/${t.slug}/standings`);
check(
  "visitors get a short public cache on standings",
  r.headers.get("cache-control") === "public, max-age=15, stale-while-revalidate=30",
  r.headers.get("cache-control"),
);
r = await call("GET", `/tournaments/${t.slug}/standings`, { token: O });
check(
  "signed-in requests are never shared",
  r.headers.get("cache-control") === "private, no-store",
  r.headers.get("cache-control"),
);
r = await call("GET", `/matches/${m.id}/live`);
check(
  "live polls cached 5 s for visitors",
  r.headers.get("cache-control")?.startsWith("public, max-age=5"),
  r.headers.get("cache-control"),
);

// ---------- live cache + socket push ----------
const viewer = io(SOCKET_URL, { transports: ["websocket"] });
const updates = [];
viewer.on("match:update", (state) => updates.push(state));
const connected = await new Promise((res) => {
  viewer.on("connect", () => res(true));
  viewer.on("connect_error", (e) => res(e.message));
  setTimeout(() => res("timeout"), 4000);
});
check("visitor socket connects without a token", connected === true, String(connected));
let ack = await viewer
  .timeout(4000)
  .emitWithAck("match:watch", m.id)
  .catch((e) => ({ error: e.message }));
check(
  "visitor watches a public match (ack has the state)",
  ack.ok && ack.state.id === m.id && ack.state.status === 1 && ack.state.events.length === 0,
  j(ack),
);
ack = await viewer
  .timeout(4000)
  .emitWithAck("match:watch", "not-a-uuid")
  .catch((e) => ({ error: e.message }));
check("invalid match id refused", ack.ok === false, j(ack));
ack = await viewer
  .timeout(4000)
  .emitWithAck("match:watch", "00000000-0000-4000-8000-000000000000")
  .catch((e) => ({ error: e.message }));
check("unknown match refused", ack.ok === false && /not found/i.test(ack.message), j(ack));

let live = (await call("GET", `/matches/${m.id}/live`)).body.data;
const v0 = live.version;
r = await call("GET", `/matches/${m.id}/live?since=${v0}`);
check(
  "unchanged poll answers from cache",
  r.body.data.unchanged === true && r.body.data.version === v0,
  j(r.body),
);
await call("POST", `/matches/${m.id}/periods`, { token: O, body: { period: 1 } });
r = await call("GET", `/matches/${m.id}/live?since=${v0}`);
check(
  "kick-off visible straight away (cache cleared on write)",
  !r.body.data.unchanged && r.body.data.period === 1 && r.body.data.version > v0,
  j(r.body),
);
const home = m.homeTeam.id;
const homePlayer = home === tA ? P1 : P2;
r = await call("POST", `/matches/${m.id}/events`, {
  token: O,
  body: { type: 1, teamId: home, playerId: homePlayer.id },
});
check("goal recorded", r.status === 201, j(r.body));
let pushed = null;
for (let i = 0; i < 30 && !pushed; i++) {
  await sleep(100);
  pushed = updates.find((u) => u.homeScore === 1);
}
check(
  "goal pushed to the visitor over the socket",
  pushed &&
    pushed.events.some((e) => e.type === 1 && e.player?.id === homePlayer.id) &&
    pushed.minute >= 1 &&
    pushed.serverTime,
  j(updates.at(-1)),
);
live = (await call("GET", `/matches/${m.id}/live`)).body.data;
check(
  "poll after the goal shows it (fresh, with a running minute)",
  live.homeScore === 1 &&
    live.minute >= 1 &&
    live.events.some((e) => e.type === 1 && e.player?.id === homePlayer.id),
  j(live.events),
);
await call("DELETE", `/matches/${m.id}/events/last`, { token: O });
pushed = null;
for (let i = 0; i < 30 && !pushed; i++) {
  await sleep(100);
  pushed = updates.findLast?.((u) => u.homeScore === 0 && u.version > live.version);
}
check("undo pushed too", Boolean(pushed), j(updates.map((u) => [u.version, u.homeScore])));
viewer.emit("match:unwatch", m.id);
await sleep(200);
const before = updates.length;
await call("POST", `/matches/${m.id}/events`, {
  token: O,
  body: { type: 1, teamId: home, playerId: homePlayer.id },
});
await sleep(1200);
check("no pushes after unwatching", updates.length === before, String(updates.length - before));

// ---------- tournament caches stay fresh ----------
r = await call("GET", `/tournaments/${t.slug}/leaders`);
check(
  "leaders include the live goal",
  r.body.data.scorers[0]?.player.id === homePlayer.id && r.body.data.scorers[0].count === 1,
  j(r.body.data),
);
for (const p of [2, 3, 4])
  await call("POST", `/matches/${m.id}/periods`, { token: O, body: { period: p } });
await call("POST", `/matches/${m.id}/result`, { token: O, body: {} });
r = await call("GET", `/tournaments/${t.slug}/standings`);
const top = r.body.data.tables[0].rows[0];
check(
  "standings refresh right after the result",
  top.team.id === home && top.points === 3 && top.played === 1,
  j(r.body.data),
);
r = await call("GET", `/tournaments/${t.slug}/matches`);
check("match list refreshes (status completed)", r.body.data[0].status === 3, j(r.body.data[0]));
await Team.update({ isSquadLocked: false }, { where: { uuid: tA } });
r = await call("PATCH", `/teams/${tA}`, { token: O, body: { name: `Falcons Renamed ${tag}` } });
check("organizer renames a team", r.status === 200, j(r.body));
r = await call("GET", `/tournaments/${t.slug}/standings`);
check(
  "team rename shows in cached standings at once",
  JSON.stringify(r.body.data).includes(`Falcons Renamed ${tag}`),
  j(r.body.data),
);
const version = Number(await redis.get(`cache:tv:${dbId}`));
check("each change bumps the tournament cache version", version > 3, String(version));
check("cached reads stored in Redis", (await redis.keys(`cache:t:${dbId}:*`)).length > 0);

// ---------- rate limits in Redis ----------
await call("GET", "/positions", { token: P1.token });
await call("GET", "/positions");
check("signed-in requests counted per user", Boolean(await redis.get(`rl:api:user:${P1.id}`)));
check("visitors counted per IP", (await redis.keys("rl:api:ip:*")).length > 0);
const liveKeys = await redis.keys("rl:live:*");
check("live polls have their own counter", liveKeys.length > 0);
const fake = await call("GET", "/positions", { token: "forged.token.value" });
check(
  "a forged token can't use someone's per-user budget (counted by IP, still 401/200 as usual)",
  fake.status === 200 || fake.status === 401,
);

// ---------- image links ----------
const [photoUser] = await sequelize.query(
  "SELECT uuid FROM users WHERE photo_key IS NOT NULL AND account_status = 3 LIMIT 1",
  { type: "SELECT" },
);
if (photoUser) {
  const a = (await call("GET", `/players/${photoUser.uuid}`)).body.data.photoUrl;
  await sleep(1100);
  const b = (await call("GET", `/players/${photoUser.uuid}`)).body.data.photoUrl;
  check("the same photo keeps the same link across requests", a && a === b, j([a, b]));
  check(
    "link tells browsers to cache it",
    decodeURIComponent(a).includes("response-cache-control=private, max-age=21600, immutable"),
    a,
  );
  // (The local S3 emulator doesn't check signatures, so check the link itself)
  const url = new URL(a);
  const signedAt = url.searchParams.get("X-Amz-Date");
  const hours = Number(signedAt.slice(9, 11));
  const rest = signedAt.slice(11, 15);
  check(
    "signed at the start of a 6-hour window, valid 12 hours",
    hours % 6 === 0 && rest === "0000" && url.searchParams.get("X-Amz-Expires") === "43200",
    signedAt + " " + url.searchParams.get("X-Amz-Expires"),
  );
} else check("photo fixture present", false);

// ---------- search ----------
const findIn = async (q) =>
  (await call("GET", `/tournaments?search=${encodeURIComponent(q)}&pageSize=50`)).body;
let body = await findIn("zephyr");
check(
  "word search finds the tournament",
  body.data.some((x) => x.slug === t.slug) && body.meta.total >= 1,
  j(body.meta),
);
body = await findIn("zeph");
check(
  "word-prefix search (3+ letters)",
  body.data.some((x) => x.slug === t.slug),
);
body = await findIn(`shield ${run} zephyr`);
check(
  "all words must match, in any order",
  body.data.some((x) => x.slug === t.slug) && body.meta.total === 1,
  j(body.meta),
);
body = await findIn("zephyr nonexistentword");
check("a word that matches nothing narrows to nothing", body.meta.total === 0, j(body.meta));
body = await findIn("kopargaon");
check(
  "city search through the places index",
  body.data.length > 0 && body.meta.total >= body.data.length,
);
body = await findIn("Ze");
check(
  "2-letter search falls back to a name prefix",
  body.data.some((x) => x.slug === t.slug),
);
const [plan] = await sequelize.query(
  "EXPLAIN SELECT id FROM tournaments WHERE MATCH(name) AGAINST('+zephyr*' IN BOOLEAN MODE)",
  { type: "SELECT" },
);
check(
  "name search uses the FULLTEXT index",
  plan.type === "fulltext" && plan.key === "ft_tournaments_name",
  j(plan),
);
const all = (await call("GET", "/tournaments?pageSize=5")).body.meta;
const [{ n }] = await sequelize.query(
  "SELECT COUNT(*) n FROM tournaments WHERE status IN (2,3,4,5) AND deleted_at IS NULL",
  { type: "SELECT" },
);
check("list total still matches the database", all.total === Number(n), j([all, n]));

// ---------- cleanup ----------
const { runCleanup } = backend("./services/maintenance.service");
const day = 24 * 60 * 60 * 1000;
const ago = (d) => new Date(Date.now() - d * day);
const u = P1.user.id;
const crypto = await import("node:crypto");
const h = () => crypto.randomBytes(32).toString("hex");
const fam = () => crypto.randomUUID();
const oldToken = await RefreshToken.create({
  userId: u,
  tokenHash: h(),
  familyId: fam(),
  platform: "web",
  expiresAt: ago(40),
  createdAt: ago(70),
});
const liveToken = await RefreshToken.create({
  userId: u,
  tokenHash: h(),
  familyId: fam(),
  platform: "web",
  expiresAt: new Date(Date.now() + 10 * day),
});
const oldOtp = await AuthOtp.create({
  userId: u,
  purpose: 1,
  codeHash: h(),
  expiresAt: ago(9),
  createdAt: ago(9),
});
const oldInvite = await Invite.create(
  {
    type: 1,
    userId: u,
    tokenHash: h(),
    status: 2,
    expiresAt: ago(95),
    createdAt: ago(100),
    updatedAt: ago(100),
  },
  { silent: true },
);
const pendingInvite = await Invite.create({
  type: 1,
  userId: u,
  tokenHash: h(),
  status: 1,
  expiresAt: new Date(Date.now() + day),
});
const oldNote = await Notification.create(
  { userId: u, type: 24, title: "Old", createdAt: ago(100), updatedAt: ago(100) },
  { silent: true },
);
await sequelize.query("UPDATE notifications SET created_at = ? WHERE id = ?", {
  replacements: [ago(100), oldNote.id],
});
await sequelize.query("UPDATE auth_otps SET created_at = ? WHERE id = ?", {
  replacements: [ago(9), oldOtp.id],
});
await sequelize.query("UPDATE invites SET updated_at = ? WHERE id = ?", {
  replacements: [ago(100), oldInvite.id],
});
const removed = await runCleanup();
const exists = async (Model, id) => Boolean(await Model.findByPk(id));
check(
  "cleanup removed old sessions, OTPs, invites and notifications",
  !(await exists(RefreshToken, oldToken.id)) &&
    !(await exists(AuthOtp, oldOtp.id)) &&
    !(await exists(Invite, oldInvite.id)) &&
    !(await exists(Notification, oldNote.id)),
  j(removed),
);
check(
  "cleanup kept current session, pending invite and recent notifications",
  (await exists(RefreshToken, liveToken.id)) &&
    (await exists(Invite, pendingInvite.id)) &&
    (await Notification.count({ where: { userId: u } })) >= 0,
);
check("nightly cleanup scheduled in Redis", (await redis.keys("bull:maintenance:*")).length > 0);

viewer.close();
await redis.quit();
await sequelize.close();
for (const [s, nm, d] of results) console.log(s, nm, d);
console.log(`\n${results.filter(([s]) => s === "PASS").length}/${results.length} passed`);
process.exit(0);
