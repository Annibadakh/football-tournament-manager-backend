// Phase 8A: notifications, email queue, preferences, Socket.IO push, kick-off reminders
import fs from "node:fs";
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { io } = backend("socket.io-client");
const { Team, User, sequelize } = backend("./models");
const SOCKET_URL = (process.env.API_URL ?? "http://localhost:5055/api/v1").replace(
  /\/api\/v1$/,
  "",
);
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const j = (x) => String(JSON.stringify(x)).slice(0, 500);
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
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const logText = () => strip(fs.readFileSync(LOG, "utf8"));
const logStart = logText().length;
// Emails written to the log (SMTP not configured locally), since this run started
const emailsTo = (email, subjectPart) =>
  [
    ...logText()
      .slice(logStart)
      .matchAll(/to: "([^"]+)"\s+subject: "([^"]+)"/g),
  ].filter(([, to, subject]) => to === email && (!subjectPart || subject.includes(subjectPart)));
const run = Date.now().toString().slice(-6);
const tag = run.replace(/\d/g, (d) => "abcdefghij"[d]);
let phoneSeq = 100;
const makePlayer = async (first, positions = [4]) => {
  const fullName = `${first} ${tag[0].toUpperCase()}${tag.slice(1)}`;
  const email = `${first.toLowerCase()}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName, email, password: "Pass1234" },
  });
  let otp;
  for (let i = 0; i < 40 && !otp; i++) {
    await sleep(100);
    otp = [
      ...logText().matchAll(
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
  return { email, token, user, id: user.uuid, fullName };
};
const list = async (who, query = "") =>
  (await call("GET", `/notifications${query}`, { token: who.token ?? who })).body;
// Delivery is asynchronous (queue worker), so poll
const waitFor = async (who, predicate, ms = 6000) => {
  for (let waited = 0; waited <= ms; waited += 150) {
    const found = (await list(who, "?pageSize=50")).data.find(predicate);
    if (found) return found;
    await sleep(150);
  }
  return null;
};
const has = (who, type, titlePart) =>
  waitFor(who, (n) => n.type === type && (!titlePart || n.title.includes(titlePart)));
const count = async (who, type) =>
  (await list(who, "?pageSize=50")).data.filter((n) => n.type === type).length;

const A = await login("owner@maidaan.test", "Owner1234");
const ORG_EMAIL = "organizer@maidaan.test";
const O = await login(ORG_EMAIL, "Organizer1");
const orgId = (await call("GET", "/me", { token: O })).body.data.id;
const cityId = (
  await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-kopargaon" } })
).body.data.id;
const venueId = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-sanjivani-ground" } })
).body.data.id;
const cats = (await call("GET", "/tournament-categories")).body.data;
const T = { O };

const makeTournament = async (label, { entryFee = 0 } = {}) => {
  const t = (
    await call("POST", "/tournaments", {
      token: A,
      body: { name: `${label} ${run}`, organizerId: orgId, cityPlaceId: cityId },
    })
  ).body.data;
  const u = await call("PATCH", `/tournaments/${t.slug}`, {
    token: O,
    body: {
      tournamentFormat: 1,
      gameFormatId: cats.gameFormats[2].id,
      ageGroupId: cats.ageGroups[0].id,
      genderCategoryId: cats.genderCategories[0].id,
      startDate: "2026-12-20",
      endDate: "2026-12-22",
      registrationDeadline: "2026-12-15",
      entryFee,
      minTeams: 2,
      maxTeams: 8,
      minSquadSize: 5,
      maxSquadSize: 12,
      venuePlaceId: venueId,
    },
  });
  const s = await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  if (u.status !== 200 || s.status !== 200) console.log("SETUP", j(u.body), j(s.body));
  await call("PUT", `/tournaments/${t.slug}/grounds`, {
    token: O,
    body: { grounds: [{ name: "Main" }] },
  });
  return { slug: t.slug, uuid: t.id, opened: s.status };
};

// ---------- players ----------
const P1 = await makePlayer("Pranav");
const P2 = await makePlayer("Parth", [3]);
const P3 = await makePlayer("Pratik");
const P4 = await makePlayer("Pavan", [2]);
const S1 = await makePlayer("Sahil", [1]);
const OUT = await makePlayer("Omkar");

// ---------- API basics ----------
let r = await call("GET", "/notifications");
check("notifications need a login", r.status === 401);
r = await call("GET", "/notifications/unread-count", { token: P1.token });
check(
  "fresh account: unread count 0",
  r.status === 200 && r.body.data.unreadCount === 0,
  j(r.body),
);
r = await call("GET", "/me/notification-settings", { token: P1.token });
check(
  "email switches default to on",
  r.status === 200 &&
    r.body.data.emailMatchUpdates &&
    r.body.data.emailTeamUpdates &&
    r.body.data.emailAwardUpdates,
  j(r.body),
);
r = await call("PATCH", "/me/notification-settings", { token: P1.token, body: { accountRole: 1 } });
check("settings accept only the email switches", r.status === 400, j(r.body));

// ---------- Socket.IO ----------
const pushed = [];
const socket = io(SOCKET_URL, { auth: { token: P1.token }, transports: ["websocket"] });
socket.on("notification", (payload) => pushed.push(payload.notification));
const connected = await new Promise((resolve) => {
  socket.on("connect", () => resolve(true));
  socket.on("connect_error", () => resolve(false));
  setTimeout(() => resolve(false), 4000);
});
check("socket connects with an access token", connected);
const bad = io(SOCKET_URL, {
  auth: { token: "nope" },
  transports: ["websocket"],
  reconnection: false,
});
const badResult = await new Promise((resolve) => {
  bad.on("connect", () => resolve("connected"));
  bad.on("connect_error", (e) => resolve(e.message));
  setTimeout(() => resolve("timeout"), 4000);
});
check("socket refuses a bad token", badResult === "unauthorized", badResult);
bad.close();

// ---------- team registration ----------
const T1 = await makeTournament("Notify Cup");
check("tournament open for registration", T1.opened === 200);
r = await call("POST", `/tournaments/${T1.slug}/team-requests`, {
  token: P1.token,
  body: { name: `Pune Panthers ${tag}`, shortName: "PPN", jerseyNumber: 9, positionId: 4 },
});
if (r.status !== 201) {
  console.log("REQ FAIL", j(r.body));
}
const team1 = r.body.data?.id;
check("captain requests a team", r.status === 201, j(r.body));
let n = await has(O, 1, "New team request");
check(
  "organizer notified of the request (in-app)",
  n && n.link === `/dashboard/tournaments/${T1.uuid}` && n.data.teamId === team1,
  j(n),
);
await sleep(300);
check("organizer emailed about the request", emailsTo(ORG_EMAIL, "New team request").length >= 1);
check("the captain isn't notified of their own request", (await count(P1, 1)) === 0);

r = await call("PATCH", `/teams/${team1}/review`, { token: O, body: { decision: "approve" } });
n = await has(P1, 2);
check("captain notified of approval", r.status === 200 && n && n.link === `/teams/${team1}`, j(n));
await sleep(300);
check(
  "approval pushed live over the socket",
  pushed.some((p) => p.type === 2 && p.id === n?.id),
  j(pushed),
);
check(
  "approval email (existing) still sent once",
  emailsTo(P1.email, "is in").length === 1,
  j(emailsTo(P1.email)),
);

r = await call("POST", `/tournaments/${T1.slug}/team-requests`, {
  token: P3.token,
  body: { name: `Rahuri Rockets ${tag}`, shortName: "RRK", jerseyNumber: 7, positionId: 4 },
});
const team2 = r.body.data.id;
await call("PATCH", `/teams/${team2}/review`, {
  token: O,
  body: { decision: "reject", reason: "Name clash" },
});
n = await has(P3, 3);
check("captain notified of rejection with the reason", n && n.body === "Name clash", j(n));
r = await call("POST", `/tournaments/${T1.slug}/team-requests`, {
  token: P3.token,
  body: { name: `Rahuri Rockets2 ${tag}`, shortName: "RR2", jerseyNumber: 7, positionId: 4 },
});
const team3 = r.body.data.id;
await call("PATCH", `/teams/${team3}/review`, { token: O, body: { decision: "approve" } });

// ---------- squad invites ----------
r = await call("POST", `/teams/${team1}/members`, {
  token: P1.token,
  body: { player: { userId: P2.id }, positionId: 3, jerseyNumber: 10 },
});
n = await has(P2, 5);
check("invited player notified", r.status === 201 && n && n.title.includes(P1.fullName), j(n));
const inv2 = (await call("GET", "/me/invitations", { token: P2.token })).body.data[0];
r = await call("POST", `/me/invitations/${inv2.id}/response`, {
  token: P2.token,
  body: { accept: true },
});
n = await has(P1, 7);
check(
  "captain notified when the player joins",
  r.status === 200 && n && n.title.includes(P2.fullName),
  j([r.body, n]),
);
await call("POST", `/teams/${team3}/members`, {
  token: P3.token,
  body: { player: { userId: P4.id }, positionId: 2, jerseyNumber: 4 },
});
const inv4 = (await call("GET", "/me/invitations", { token: P4.token })).body.data[0];
await call("POST", `/me/invitations/${inv4.id}/response`, {
  token: P4.token,
  body: { accept: false },
});
n = await has(P3, 8);
check("captain notified when the player declines", n && n.title.includes("declined"), j(n));
await call("POST", `/teams/${team3}/members`, {
  token: P3.token,
  body: { player: { userId: OUT.id }, positionId: 4, jerseyNumber: 5 },
});
const invO = (await call("GET", "/me/invitations", { token: OUT.token })).body.data[0];
await call("POST", `/me/invitations/${invO.id}/response`, {
  token: OUT.token,
  body: { accept: true },
});

// ---------- staff invite ----------
r = await call("POST", `/tournaments/${T1.slug}/staff`, {
  token: O,
  body: { staffRole: 1, person: { userId: S1.id } },
});
n = await has(S1, 6);
check(
  "invited scorer notified",
  r.status === 201 && n && n.title.includes("scorer"),
  j([r.body, n]),
);
const invS = (await call("GET", "/me/invitations", { token: S1.token })).body.data[0];
await call("POST", `/me/invitations/${invS.id}/response`, {
  token: S1.token,
  body: { accept: true },
});

// ---------- fixtures + preferences ----------
r = await call("PATCH", "/me/notification-settings", {
  token: P2.token,
  body: { emailMatchUpdates: false },
});
check(
  "player switches off match emails",
  r.status === 200 &&
    r.body.data.emailMatchUpdates === false &&
    r.body.data.emailAwardUpdates === true,
  j(r.body),
);
await Team.update({ isSquadLocked: true }, { where: { uuid: [team1, team3] } });
r = await call("POST", `/tournaments/${T1.slug}/fixtures`, {
  token: O,
  body: {
    legs: 2,
    schedule: {
      startDate: "2026-12-20",
      firstKickoff: "09:00",
      lastKickoff: "17:00",
      slotMinutes: 90,
    },
  },
});
check("fixtures generated with a schedule", r.status === 201 || r.status === 200, j(r.body));
n = await has(P2, 20, "Fixtures are out");
check("squad members told fixtures are out", n && n.body.includes("kick-off time"), j(n));
check("scorer told fixtures are out", Boolean(await has(S1, 20, "Fixtures are out")));
await sleep(500);
check(
  "only one fixtures notification (scheduling stayed silent)",
  (await count(P2, 20)) === 1,
  String(await count(P2, 20)),
);
check(
  "fixtures email to a player with match emails on",
  emailsTo(P1.email, "Fixtures are out").length === 1,
);
check(
  "no fixtures email to the player who switched them off",
  emailsTo(P2.email, "Fixtures are out").length === 0,
);

let matches = (await call("GET", `/tournaments/${T1.slug}/matches`)).body.data;
const [m1, m2] = matches;
r = await call("PATCH", `/matches/${m1.id}`, {
  token: O,
  body: { scheduledAt: "2026-12-21T05:30:00Z" },
});
n = await has(P1, 21);
check(
  "time change notifies both squads",
  r.status === 200 &&
    n &&
    n.body.includes("Mon 21 Dec, 11:00 am") &&
    n.link === `/matches/${m1.id}`,
  j(n),
);
check("other squad notified too", Boolean(await has(P3, 21)));
await sleep(300);
check(
  "reschedule email respects the switch",
  emailsTo(P1.email, "Match updated").length === 1 &&
    emailsTo(P2.email, "Match updated").length === 0,
);
check("the organizer who changed it isn't notified", (await count(O, 21)) === 0);
r = await call("PATCH", `/matches/${m1.id}`, { token: O, body: { roundName: "Opening match" } });
await sleep(800);
check("a round-name edit doesn't notify", (await count(P1, 21)) === 1);

// ---------- kick-off reminder ----------
const soon = (s) => new Date(Date.now() + 60 * 60 * 1000 + s * 1000).toISOString();
r = await call("PATCH", `/matches/${m2.id}`, { token: O, body: { scheduledAt: soon(3) } });
r = await call("PATCH", `/matches/${m2.id}`, { token: O, body: { scheduledAt: soon(6) } });
check("match moved to just over an hour from now", r.status === 200, j(r.body));
n = await waitFor(P1, (x) => x.type === 23, 12000);
await sleep(1500);
check(
  "kick-off reminder 60 min before (squad)",
  n && n.title.startsWith("Kick-off in 60 minutes"),
  j(n),
);
check("kick-off reminder to the scorer", Boolean(await has(S1, 23)));
check(
  "the earlier, stale reminder didn't fire",
  (await count(P1, 23)) === 1,
  String(await count(P1, 23)),
);

// ---------- live: card notice, result ----------
await call("PATCH", `/tournaments/${T1.slug}/status`, { token: O, body: { status: 3 } });
for (const p of [1, 2, 3, 4])
  await call("POST", `/matches/${m1.id}/periods`, { token: S1.token, body: { period: p } });
const home = matches[0].homeTeam.id;
const homeCaptain = home === team1 ? P1 : P3;
const homePlayer = home === team1 ? P2 : OUT;
r = await call("POST", `/matches/${m1.id}/events`, {
  token: S1.token,
  body: { type: 4, teamId: home, playerId: homePlayer.id },
});
check("red card recorded", r.status === 201, j(r.body));
r = await call("POST", `/matches/${m1.id}/result`, { token: S1.token, body: {} });
check("result declared", r.status === 200, j(r.body));
n = await has(P1, 24, "Full time");
check("both squads told the result", n && Boolean(await has(P3, 24)), j(n));
n = await has(O, 26);
check("organizer gets the card notice", n && n.title.includes(homePlayer.fullName), j(n));
check("home captain gets the card notice", Boolean(await has(homeCaptain, 26)));
check("scorers get the card notice", Boolean(await has(S1, 26)));
const awayCaptain = homeCaptain === P1 ? P3 : P1;
await sleep(300);
check("the other captain doesn't get it", (await count(awayCaptain, 26)) === 0);
check("card notices are in-app only", emailsTo(ORG_EMAIL, "Card notice").length === 0);
r = await call("POST", `/matches/${m1.id}/reopen`, {
  token: A,
  body: { reason: "Wrong scorer entry" },
});
check("admin reopens the result", r.status === 200, j(r.body));
check(
  "squads told the result was reopened",
  Boolean(await has(P1, 25)) && Boolean(await has(P3, 25)),
);

// ---------- cancel / add / remove ----------
r = await call("POST", `/matches/${m2.id}/cancellation`, { token: O });
n = await has(P3, 22);
check(
  "cancelled match notifies squads",
  r.status === 200 && n && n.title.startsWith("Match cancelled"),
  j(n),
);
r = await call("POST", `/tournaments/${T1.slug}/matches`, {
  token: O,
  body: { homeTeamId: team1, awayTeamId: team3, scheduledAt: "2026-12-22T04:30:00Z" },
});
const added = r.body.data.match;
n = await has(P1, 20, "New match");
check(
  "new match notifies squads",
  r.status === 201 && n && n.link === `/matches/${added.id}`,
  j([r.body, n]),
);
r = await call("DELETE", `/matches/${added.id}`, { token: O });
n = await waitFor(P1, (x) => x.type === 22 && x.data?.matchId === added.id);
check(
  "removed match notifies squads (links to the tournament)",
  r.status === 200 && n && n.link.startsWith("/tournaments/"),
  j(n),
);

// ---------- awards ----------
r = await call("POST", `/tournaments/${T1.slug}/awards`, {
  token: O,
  body: { title: "Best defender", playerId: P2.id },
});
n = await has(P2, 40);
check(
  "player told about their award",
  r.status === 201 && n && n.title === "You won: Best defender",
  j(n),
);
await sleep(300);
check("award email sent (award emails still on)", emailsTo(P2.email, "You won").length === 1);
r = await call("POST", `/tournaments/${T1.slug}/awards`, {
  token: O,
  body: { title: "Fair play", teamId: team3 },
});
n = await has(P3, 40);
check("captain told about a team award", n && n.title === "Your team won: Fair play", j(n));

// ---------- payments + tournament cancelled ----------
const T2 = await makeTournament("Paid Cup", { entryFee: 500 });
r = await call("POST", `/tournaments/${T2.slug}/team-requests`, {
  token: P4.token,
  body: { name: `Akole Aces ${tag}`, shortName: "AKA", jerseyNumber: 3, positionId: 2 },
});
const team4 = r.body.data.id;
await call("PATCH", `/teams/${team4}/review`, { token: O, body: { decision: "approve" } });
r = await call("PATCH", `/teams/${team4}/confirmation`, {
  token: O,
  body: { amount: 500, mode: 1 },
});
n = await has(P4, 9);
check(
  "captain told the payment was received",
  r.status === 200 && n && n.body.includes("₹500"),
  j([r.body, n]),
);
await sleep(300);
check(
  "organizer who recorded it isn't notified",
  !(await list(O, "?pageSize=50")).data.some((x) => x.type === 9 && x.data?.teamId === team4),
);
check("no payment email", emailsTo(P4.email, "Payment received").length === 0);
r = await call("PATCH", `/tournaments/${T2.slug}/status`, { token: O, body: { status: 5 } });
n = await has(P4, 27);
check(
  "squads told the tournament is cancelled",
  r.status === 200 && n && n.title.includes("cancelled"),
  j(n),
);
await sleep(300);
check("tournament cancellation email", emailsTo(P4.email, "has been cancelled").length === 1);

// ---------- read state ----------
let body = await list(P1, "?pageSize=3");
check(
  "list is paged, newest first, with unread count",
  body.data.length === 3 &&
    body.meta.total > 3 &&
    body.meta.unreadCount === body.meta.total &&
    new Date(body.data[0].createdAt) >= new Date(body.data[2].createdAt),
  j(body.meta),
);
check(
  "items hide internal ids and emails",
  !JSON.stringify(body.data).includes("@") &&
    body.data.every((x) => typeof x.id === "string" && !("userId" in x)),
);
r = await call("PATCH", `/notifications/${body.data[0].id}/read`, { token: P1.token });
check("mark one read", r.status === 200 && r.body.data.isRead, j(r.body));
r = await call("GET", "/notifications/unread-count", { token: P1.token });
check(
  "unread count drops by one",
  r.body.data.unreadCount === body.meta.unreadCount - 1,
  j(r.body),
);
r = await call("PATCH", `/notifications/${body.data[1].id}/read`, { token: P3.token });
check("can't read someone else's notification", r.status === 404);
r = await call("POST", "/notifications/read-all", { token: P1.token });
body = await list(P1, "?unreadOnly=true");
check(
  "mark all read",
  r.status === 200 && body.data.length === 0 && body.meta.unreadCount === 0,
  j(body.meta),
);

// ---------- security emails ignore the switches ----------
await call("PATCH", "/me/notification-settings", {
  token: P2.token,
  body: { emailMatchUpdates: false, emailTeamUpdates: false, emailAwardUpdates: false },
});
await call("POST", "/auth/password-reset-otp", { body: { email: P2.email } });
await sleep(500);
check(
  "password reset email still sent with every switch off",
  emailsTo(P2.email, "password reset code").length === 1,
);

// ---------- queue ----------
const { default: IORedis } = await import(backend.resolve("ioredis"));
const redis = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
check("emails went through the Redis queue", Number(await redis.get("bull:email:id")) > 0);
check("notifications went through the Redis queue", Number(await redis.get("bull:notify:id")) > 0);
await redis.quit();

socket.close();
await sequelize.close();
for (const [s, name, d] of results) console.log(s, name, d);
console.log(`\n${results.filter(([s]) => s === "PASS").length}/${results.length} passed`);
process.exit(0);
