// Phase 5B live scoring API end-to-end checks (run from the backend folder)
import fs from "node:fs";
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { Team, TeamMember, TournamentStaff, User, sequelize } = backend("./models");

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
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const run = Date.now().toString().slice(-6);
const makePlayer = async (name) => {
  const email = `${name.toLowerCase().replace(/\s/g, "")}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName: name, email, password: "Pass1234" },
  });
  const token = r.body.data.accessToken;
  await sleep(250);
  const otp = [
    ...strip(fs.readFileSync(LOG, "utf8")).matchAll(
      new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g"),
    ),
  ].at(-1)[1];
  await call("POST", "/auth/email-verification", {
    token,
    body: { otp, phone: `6${run}${String(Math.floor(Math.random() * 900) + 100)}`.slice(0, 10) },
  });
  return { email, token: await login(email, "Pass1234") };
};

const A = await login("owner@maidaan.test", "Owner1234");
const O = await login("organizer@maidaan.test", "Organizer1");
const orgId = (await call("GET", "/me", { token: O })).body.data.id;
const cityId = (
  await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-shirdi" } })
).body.data.id;
const venueId = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-shirdi-turf" } })
).body.data.id;
const cats = (await call("GET", "/tournament-categories")).body.data;
const scorer = await makePlayer("Sameer Scorer");
const outsider = await makePlayer("Omkar Outsider");
const scorerUser = await User.findOne({ where: { email: scorer.email } });
// Squad members: guest accounts created for this run (a fresh database has no one else)
const pool = [];
for (let i = 0; i < 120; i += 1) {
  const guest = await User.create({
    fullName: `Pool Player ${i + 1}`,
    email: `pool${run}-${i}@maidaan.test`,
    accountRole: 4,
    accountStatus: 1,
  });
  pool.push(guest.id);
}
let poolIndex = 0;

const makeTournament = async (label, format, teamCount) => {
  const t = (
    await call("POST", "/tournaments", {
      token: A,
      body: { name: `${label} ${run}`, organizerId: orgId, cityPlaceId: cityId },
    })
  ).body.data;
  await call("PATCH", `/tournaments/${t.slug}`, {
    token: O,
    body: {
      tournamentFormat: format,
      gameFormatId: cats.gameFormats[2].id,
      ageGroupId: cats.ageGroups[0].id,
      genderCategoryId: cats.genderCategories[0].id,
      startDate: "2027-05-10",
      endDate: "2027-05-20",
      registrationDeadline: "2027-05-05",
      entryFee: 0,
      minTeams: 2,
      maxTeams: 16,
      minSquadSize: 5,
      maxSquadSize: 12,
      venuePlaceId: venueId,
    },
  });
  await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  const dbId = (
    await sequelize.query("SELECT id FROM tournaments WHERE slug = ?", {
      replacements: [t.slug],
      plain: true,
    })
  ).id;
  await TournamentStaff.create({
    tournamentId: dbId,
    userId: scorerUser.id,
    staffRole: 1,
    status: 2,
    joinedAt: new Date(),
  });
  const teams = [];
  for (let i = 0; i < teamCount; i += 1) {
    const members = pool.slice(poolIndex, poolIndex + 3);
    poolIndex += 3;
    const team = await Team.create({
      tournamentId: dbId,
      name: `${label.split(" ")[0]} Team ${i + 1}`,
      shortName: `${label[0]}T${i + 1}`,
      captainUserId: members[0],
      status: 4,
      source: 1,
      isSquadLocked: true,
      confirmedAt: new Date(),
    });
    for (const [k, userId] of members.entries())
      await TeamMember.create({
        teamId: team.id,
        tournamentId: dbId,
        userId,
        positionId: 4 - (k % 4),
        jerseyNumber: k + 7,
        isCaptain: k === 0,
        status: 2,
        joinedAt: new Date(),
      });
    teams.push(team.uuid);
  }
  return { slug: t.slug, teams };
};
const S = scorer.token;
const period = (m, p, token = S) =>
  call("POST", `/matches/${m}/periods`, { token, body: { period: p } });
const toFullTime = async (m) => {
  for (const p of [1, 2, 3, 4]) {
    const r = await period(m, p);
    if (r.status !== 200) return r;
  }
  return { status: 200 };
};
const ev = (m, body, token = S) => call("POST", `/matches/${m}/events`, { token, body });
const consoleOf = async (m) => (await call("GET", `/matches/${m}/console`, { token: S })).body.data;
const GOAL = 1,
  OWN = 2,
  YELLOW = 3,
  RED = 4;

// ================= Knockout with third place =================
const K = await makeTournament("Knock Cup", 2, 4);
let matches = (
  await call("POST", `/tournaments/${K.slug}/fixtures`, { token: O, body: { thirdPlace: true } })
).body.data;
const [sf1, sf2] = matches.filter((m) => m.roundName === "Semi-final");
const final = matches.find((m) => m.roundName === "Final");
const third = matches.find((m) => m.isThirdPlace);
let r = await period(sf1.id, 1);
check("can't kick off before the tournament starts", r.status === 409, j(r.body));
r = await call("PATCH", `/tournaments/${K.slug}/status`, { token: O, body: { status: 3 } });
check("tournament started (ongoing)", r.status === 200, j(r.body));
r = await call("GET", `/matches/${sf1.id}/console`, { token: outsider.token });
check("non-scorer can't open the console", r.status === 403, j(r.body));
let con = await consoleOf(sf1.id);
check(
  "scorer console has both squads",
  con.squads.home.length === 3 && con.squads.away.length === 3 && con.match.status === 1,
  j(con).slice(0, 200),
);
const H = con.squads.home,
  W = con.squads.away;
const homeId = con.match.homeTeam.id,
  awayId = con.match.awayTeam.id;
r = await ev(sf1.id, { type: GOAL, teamId: homeId, playerId: H[0].id });
check("no events before kick-off", r.status === 409, j(r.body));
r = await period(sf1.id, 2);
check("can't skip to half-time", r.status === 400, j(r.body));
r = await period(sf1.id, 1);
check(
  "kick-off → live, 0–0, minute 1",
  r.status === 200 &&
    r.body.data.status === 2 &&
    r.body.data.homeScore === 0 &&
    r.body.data.minute === 1 &&
    r.body.data.events.length === 1,
  j(r.body),
);
r = await ev(sf1.id, { type: GOAL, teamId: homeId, playerId: H[0].id, assistId: H[1].id });
check(
  "goal with assist → 1–0",
  r.status === 201 &&
    r.body.data.homeScore === 1 &&
    r.body.data.events.at(-1).assist.fullName &&
    r.body.data.events.at(-1).minute === 1,
  j(r.body),
);
r = await ev(sf1.id, { type: GOAL, teamId: homeId, playerId: W[0].id });
check(
  "player from the other squad rejected",
  r.status === 400 && r.body.errors[0].field === "playerId",
  j(r.body),
);
r = await ev(sf1.id, { type: GOAL, teamId: homeId, playerId: H[0].id, assistId: H[0].id });
check(
  "assist can't be the scorer",
  r.status === 400 && r.body.errors[0].field === "assistId",
  j(r.body),
);
r = await ev(sf1.id, { type: YELLOW, teamId: homeId, playerId: H[2].id, assistId: H[1].id });
check("cards have no assist", r.status === 400, j(r.body));
r = await ev(sf1.id, { type: OWN, teamId: awayId, playerId: W[1].id, minute: 12 });
check(
  "away own goal counts for home → 2–0 at 12'",
  r.body.data.homeScore === 2 &&
    r.body.data.awayScore === 0 &&
    r.body.data.events.at(-1).minute === 12,
  j(r.body),
);
r = await ev(sf1.id, { type: YELLOW, teamId: awayId, playerId: W[2].id });
r = await ev(sf1.id, { type: YELLOW, teamId: awayId, playerId: W[2].id });
check(
  "second yellow adds a red automatically",
  r.status === 201 &&
    r.body.message.includes("red") &&
    r.body.data.events.at(-1).type === RED &&
    r.body.data.events.at(-1).isSecondYellow,
  j(r.body),
);
r = await ev(sf1.id, { type: YELLOW, teamId: awayId, playerId: W[2].id });
check("sent-off player can't get more cards", r.status === 400, j(r.body));
r = await call("DELETE", `/matches/${sf1.id}/events/last`, { token: S });
check(
  "undo removes the auto red and the 2nd yellow",
  r.status === 200 &&
    r.body.data.events.filter((e) => e.type === YELLOW).length === 1 &&
    !r.body.data.events.some((e) => e.type === RED),
  j(r.body.data.events.map((e) => e.type)),
);
r = await ev(sf1.id, { type: RED, teamId: awayId, playerId: W[2].id });
check(
  "straight red",
  r.status === 201 &&
    r.body.data.events.at(-1).type === RED &&
    !r.body.data.events.at(-1).isSecondYellow,
);
const version = r.body.data.version;
r = await call("GET", `/matches/${sf1.id}/live?since=${version}`);
check(
  "live poll: unchanged since version",
  r.status === 200 && r.body.data.unchanged === true && r.body.data.version === version,
  j(r.body),
);
r = await call("GET", `/matches/${sf1.id}/live?since=${version - 1}`);
check(
  "live poll: full state when changed",
  r.body.data.homeScore === 2 && r.body.data.events.length >= 5 && r.body.data.serverTime,
  j(r.body).slice(0, 150),
);
r = await call("POST", `/matches/${sf1.id}/result`, { token: S, body: {} });
check("result needs full time", r.status === 409, j(r.body));
for (const p of [2, 3, 4]) await period(sf1.id, p);
r = await call("POST", `/matches/${sf1.id}/result`, {
  token: S,
  body: { decidedBy: 3, winnerTeamId: awayId },
});
check(
  "penalties rejected when not level",
  r.status === 400 && r.body.errors[0].field === "decidedBy",
  j(r.body),
);
r = await call("POST", `/matches/${sf1.id}/result`, { token: S, body: { potmPlayerId: H[0].id } });
check(
  "result declared: home wins 2–0, POTM",
  r.status === 200 &&
    r.body.data.status === 3 &&
    r.body.data.winnerTeamId === homeId &&
    r.body.data.decidedBy === 1 &&
    r.body.data.potm.fullName,
  j(r.body).slice(0, 250),
);
r = await ev(sf1.id, { type: GOAL, teamId: homeId, playerId: H[0].id });
check("scores locked after the result", r.status === 409, j(r.body));
r = await call("DELETE", `/matches/${sf1.id}/events/last`, { token: S });
check("undo locked after the result", r.status === 409);
let fin = (await call("GET", `/matches/${final.id}`)).body.data;
let thr = (await call("GET", `/matches/${third.id}`)).body.data;
check(
  "SF1 winner → final home slot, loser → third place",
  fin.homeTeam?.id === homeId && thr.homeTeam?.id === awayId,
  j([fin.homeTeam, thr.homeTeam]),
);
const thirdConsole = await consoleOf(third.id);
const sentOff = thirdConsole.squads.home.find((p) => p.id === W[2].id);
check(
  "console flags the sent-off player before their next match",
  sentOff?.notices.length === 1 && sentOff.notices[0].reason === 1,
  j(sentOff),
);

// SF2: level → penalties
con = await consoleOf(sf2.id);
const H2 = con.squads.home,
  W2 = con.squads.away;
const h2 = con.match.homeTeam.id,
  a2 = con.match.awayTeam.id;
await toFullTime(sf2.id);
await ev(sf2.id, { type: GOAL, teamId: h2, playerId: H2[0].id });
r = await ev(sf2.id, { type: GOAL, teamId: a2, playerId: W2[0].id, assistId: W2[1].id });
check(
  "events allowed at full time (late corrections)",
  r.status === 201 && r.body.data.homeScore === 1 && r.body.data.awayScore === 1,
  j(r.body),
);
r = await call("POST", `/matches/${sf2.id}/result`, { token: S, body: {} });
check("level knockout needs penalties or a tie", r.status === 400, j(r.body));
r = await call("POST", `/matches/${sf2.id}/result`, { token: S, body: { decidedBy: 3 } });
check("penalties need a winner", r.status === 400, j(r.body));
r = await call("POST", `/matches/${sf2.id}/result`, {
  token: S,
  body: { decidedBy: 3, winnerTeamId: a2 },
});
check(
  "penalties: away wins, score stays 1–1",
  r.status === 200 &&
    r.body.data.decidedBy === 3 &&
    r.body.data.winnerTeamId === a2 &&
    r.body.data.homeScore === 1,
  j(r.body).slice(0, 200),
);
fin = (await call("GET", `/matches/${final.id}`)).body.data;
thr = (await call("GET", `/matches/${third.id}`)).body.data;
check(
  "final and third place both filled",
  fin.awayTeam?.id === a2 && thr.awayTeam?.id === h2,
  j([fin.awayTeam, thr.awayTeam]),
);

// Third place: extra time
con = await consoleOf(third.id);
await toFullTime(third.id);
r = await period(third.id, 5);
check(
  "extra time allowed in knockouts",
  r.status === 200 && r.body.data.period === 5 && r.body.data.minute === 41,
  j(r.body),
);
r = await ev(third.id, {
  type: GOAL,
  teamId: con.match.awayTeam.id,
  playerId: con.squads.away[0].id,
});
for (const p of [6, 7, 8]) await period(third.id, p);
r = await call("POST", `/matches/${third.id}/result`, { token: S, body: {} });
check(
  "extra-time winner recorded as extra time",
  r.status === 200 &&
    r.body.data.decidedBy === 2 &&
    r.body.data.winnerTeamId === con.match.awayTeam.id,
  j(r.body).slice(0, 200),
);

// Final: walkover by organizer only
r = await call("POST", `/matches/${final.id}/walkover`, {
  token: S,
  body: { type: "walkover", winnerTeamId: homeId },
});
check("scorer can't award a walkover", r.status === 403, j(r.body));
r = await call("POST", `/matches/${final.id}/walkover`, {
  token: O,
  body: { type: "walkover", winnerTeamId: homeId },
});
check(
  "organizer awards walkover: 3–0",
  r.status === 200 &&
    r.body.data.status === 5 &&
    r.body.data.homeScore === 3 &&
    r.body.data.awayScore === 0 &&
    r.body.data.winnerTeamId === homeId,
  j(r.body).slice(0, 200),
);
r = await call("GET", `/tournaments/${K.slug}/bracket`);
check(
  "bracket shows winners",
  r.body.data.rounds.at(-1).matches[0].winnerTeamId === homeId &&
    r.body.data.thirdPlace.status === 3,
);

// ---------- Admin reopens results ----------
const reopen = (m, token, reason = "Wrong scorer entered the goal") =>
  call("POST", `/matches/${m}/reopen`, { token, body: { reason } });
r = await reopen(final.id, O);
check("organizer can't reopen a result (admin only)", r.status === 403, j(r.body));
r = await reopen(final.id, S);
check("scorer can't reopen a result", r.status === 403);
r = await reopen(final.id, A, "oops");
check("reopen needs a reason", r.status === 400 && r.body.errors[0].field === "reason", j(r.body));
check(
  "console tells who may reopen",
  (await consoleOf(sf1.id)).canReopen === false &&
    (await call("GET", `/matches/${sf1.id}/console`, { token: A })).body.data.canReopen === true,
);
r = await reopen(final.id, A);
check(
  "admin reopens the walkover → scheduled, score cleared",
  r.status === 200 &&
    r.body.data.status === 1 &&
    r.body.data.homeScore === null &&
    r.body.data.winnerTeamId === null &&
    r.body.data.homeTeam.id === homeId,
  j(r.body).slice(0, 250),
);
r = await reopen(sf1.id, A);
check(
  "SF1 can't reopen: the third-place match it fed has been played",
  r.status === 409 && r.body.message.includes(`M${third.matchNumber}`),
  j(r.body),
);
r = await reopen(third.id, A, "Extra-time goal credited to the wrong player");
check(
  "reopen an extra-time match → live at end of extra time",
  r.status === 200 &&
    r.body.data.status === 2 &&
    r.body.data.period === 8 &&
    r.body.data.homeScore + r.body.data.awayScore === 1,
  j(r.body).slice(0, 250),
);
const thirdLogs = (await call("GET", `/matches/${third.id}/console`, { token: A })).body.data.logs;
check(
  "reopen is in the match log with the reason",
  thirdLogs.some(
    (l) =>
      l.action === "result_reopened" &&
      l.payload.reason.includes("wrong player") &&
      l.payload.previousStatus === 3,
  ),
  j(thirdLogs.slice(0, 2)),
);
r = await call("DELETE", `/matches/${third.id}/events/last`, { token: S });
const thirdCon = await consoleOf(third.id);
r = await ev(third.id, {
  type: GOAL,
  teamId: thirdCon.match.homeTeam.id,
  playerId: thirdCon.squads.home[0].id,
});
r = await call("POST", `/matches/${third.id}/result`, { token: S, body: {} });
check(
  "corrected and declared again (extra time, new winner)",
  r.status === 200 &&
    r.body.data.decidedBy === 2 &&
    r.body.data.winnerTeamId === thirdCon.match.homeTeam.id,
  j(r.body).slice(0, 250),
);
r = await call("GET", `/tournaments/${K.slug}/leaders`);
const topScorer = r.body.data.scorers[0];
check(
  "leaders: goals (no own goals, no walkover goals) and assists",
  r.status === 200 &&
    r.body.data.scorers.reduce((n, s) => n + s.count, 0) === 4 &&
    r.body.data.assists.reduce((n, s) => n + s.count, 0) === 2 &&
    topScorer.team.name,
  j(r.body),
);
r = await call("GET", `/tournaments/${K.slug}/card-notices`, { token: S });
const red = r.body.data.find((n) => n.reason === 1);
check(
  "red card → notice for the next match",
  r.status === 200 && red && red.sourceMatch.matchNumber === sf1.matchNumber,
  j(r.body),
);
r = await call("GET", `/tournaments/${K.slug}/card-notices`, { token: outsider.token });
check("outsiders can't see notices", r.status === 403);
r = await call("PATCH", `/card-notices/${red.id}`, { token: S });
check("scorer can't mark notices handled", r.status === 403);
r = await call("PATCH", `/card-notices/${red.id}`, { token: O });
check("organizer marks the notice handled", r.status === 200 && r.body.data.handledAt);
r = await call("GET", `/tournaments/${K.slug}/card-notices`, { token: O });
check("handled notices leave the open list", !r.body.data.some((n) => n.id === red.id));
con = await consoleOf(sf1.id);
check(
  "match log records every action",
  con.logs.length >= 10 &&
    con.logs.some((l) => l.action === "event_undone") &&
    con.logs.some((l) => l.action === "result_declared") &&
    con.logs[0].actor.fullName,
  j(con.logs.map((l) => l.action)),
);
r = await call("GET", "/me/scoring", { token: S });
check(
  "/me/scoring lists the scorer's tournaments' matches",
  r.status === 200 && Array.isArray(r.body.data),
  j(r.body).slice(0, 100),
);

// ================= Groups + knockout auto-fill =================
const G = await makeTournament("Group Cup", 4, 4);
await call("POST", `/tournaments/${G.slug}/group-draw`, {
  token: O,
  body: { groupsCount: 2, qualifiersPerGroup: 1 },
});
matches = (await call("POST", `/tournaments/${G.slug}/fixtures`, { token: O, body: {} })).body.data;
await call("PATCH", `/tournaments/${G.slug}/status`, { token: O, body: { status: 3 } });
const groupMatches = matches.filter((m) => m.stage === 2);
const gFinal = matches.find((m) => m.stage === 3);
check(
  "2 group matches + final with placeholders",
  groupMatches.length === 2 && gFinal.homePlaceholder === "Group A winner",
  j(matches.map((m) => [m.stage, m.homePlaceholder])),
);
const winners = [];
for (const gm of groupMatches) {
  con = await consoleOf(gm.id);
  await toFullTime(gm.id);
  await ev(gm.id, { type: GOAL, teamId: con.match.awayTeam.id, playerId: con.squads.away[0].id });
  r = await call("POST", `/matches/${gm.id}/result`, { token: S, body: {} });
  winners.push({ group: gm.group.name, team: con.match.awayTeam.id });
  if (gm === groupMatches[0]) {
    const mid = (await call("GET", `/matches/${gFinal.id}`)).body.data;
    check("final waits until every group match is done", !mid.homeTeam && !mid.awayTeam, j(mid));
  }
}
const gf = (await call("GET", `/matches/${gFinal.id}`)).body.data;
const winnerOf = (g) => winners.find((w) => w.group === g).team;
check(
  "group winners fill the final (A1 v B1)",
  gf.homeTeam?.id === winnerOf("A") && gf.awayTeam?.id === winnerOf("B"),
  j([gf.homeTeam, gf.awayTeam, winners]),
);
r = await call("GET", `/tournaments/${G.slug}/standings`);
check(
  "group tables with qualifiers",
  r.status === 200 &&
    r.body.data.tables.length === 2 &&
    r.body.data.tables[0].qualifiers === 1 &&
    r.body.data.tables[0].rows[0].points === 3 &&
    r.body.data.tables[0].rows[0].team.id === winnerOf("A"),
  j(r.body).slice(0, 300),
);
r = await call("POST", `/matches/${groupMatches[0].id}/reopen`, {
  token: A,
  body: { reason: "Group result entered for wrong team" },
});
let gfAfter = (await call("GET", `/matches/${gFinal.id}`)).body.data;
check(
  "reopening a group match clears the filled knockout slots",
  r.status === 200 &&
    !gfAfter.homeTeam &&
    !gfAfter.awayTeam &&
    gfAfter.homePlaceholder === "Group A winner",
  j(gfAfter),
);
r = await call("POST", `/matches/${groupMatches[0].id}/result`, { token: S, body: {} });
gfAfter = (await call("GET", `/matches/${gFinal.id}`)).body.data;
check(
  "declaring again refills the final",
  r.status === 200 && gfAfter.homeTeam && gfAfter.awayTeam,
  j([gfAfter.homeTeam, gfAfter.awayTeam]),
);
r = await call("PATCH", `/tournaments/${G.slug}/status`, { token: O, body: { status: 4 } });
r = await call("POST", `/matches/${groupMatches[1].id}/reopen`, {
  token: A,
  body: { reason: "Too late to change this" },
});
check(
  "results of a completed tournament can't be reopened",
  r.status === 409 && /closed/.test(r.body.message),
  j(r.body),
);

// ================= League: draws, walkover, yellow threshold =================
const L = await makeTournament("League Cup", 1, 3);
matches = (await call("POST", `/tournaments/${L.slug}/fixtures`, { token: O, body: {} })).body.data;
await call("PATCH", `/tournaments/${L.slug}/status`, { token: O, body: { status: 3 } });
const [l1, l2, l3] = matches;
// Find a player who plays in both l1 and another match
con = await consoleOf(l1.id);
await toFullTime(l1.id);
const repeatTeam = [l1.homeTeam.id, l1.awayTeam.id].find((t) =>
  [l2, l3].some((m) => [m.homeTeam.id, m.awayTeam.id].includes(t)),
);
const repeatSide = con.match.homeTeam.id === repeatTeam ? "home" : "away";
const booked = con.squads[repeatSide][1];
await ev(l1.id, { type: YELLOW, teamId: repeatTeam, playerId: booked.id });
r = await period(l1.id, 5);
check("no extra time in a league", r.status === 400, j(r.body));
r = await call("POST", `/matches/${l1.id}/result`, { token: S, body: {} });
check(
  "league 0–0 → draw, no winner",
  r.status === 200 && r.body.data.winnerTeamId === null && r.body.data.decidedBy === 1,
  j(r.body).slice(0, 200),
);
let notices = (await call("GET", `/tournaments/${L.slug}/card-notices`, { token: O })).body.data;
check("one yellow (threshold 2) → no notice yet", notices.length === 0, j(notices));
const second = [l2, l3].find((m) => [m.homeTeam.id, m.awayTeam.id].includes(repeatTeam));
const other = [l2, l3].find((m) => m !== second);
con = await consoleOf(second.id);
await toFullTime(second.id);
await ev(second.id, { type: YELLOW, teamId: repeatTeam, playerId: booked.id });
await ev(second.id, { type: GOAL, teamId: repeatTeam, playerId: booked.id });
r = await call("POST", `/matches/${second.id}/result`, { token: S, body: {} });
notices = (await call("GET", `/tournaments/${L.slug}/card-notices`, { token: O })).body.data;
check(
  "2nd yellow across matches → notice with count",
  notices.length === 1 &&
    notices[0].reason === 2 &&
    notices[0].yellowCount === 2 &&
    notices[0].player.id === booked.id,
  j(notices),
);
r = await call("POST", `/matches/${other.id}/walkover`, {
  token: O,
  body: { type: "forfeit", winnerTeamId: other.awayTeam.id },
});
check("forfeit recorded", r.status === 200 && r.body.data.status === 6);
r = await call("GET", `/tournaments/${L.slug}/standings`);
const table = r.body.data.tables[0].rows;
const rowOf = (id) => table.find((x) => x.team.id === id);
check(
  "league table: 3 teams, 3 matches counted",
  table.length === 3 && table.reduce((n, x) => n + x.played, 0) === 6,
  j(table),
);
check(
  "forfeit counts 3–0 for the awarded team",
  rowOf(other.awayTeam.id).goalsFor >= 3 && rowOf(other.homeTeam.id).goalsAgainst >= 3,
);
check(
  "table ordered by points",
  table[0].points >= table[1].points &&
    table[1].points >= table[2].points &&
    table.every((x, i) => x.position === i + 1),
);
r = await call("POST", `/matches/${l1.id}/cancellation`, { token: O });
check("finished matches can't be cancelled", r.status === 409);

const fails = results.filter((x) => x[0] === "FAIL");
results.forEach(([s, n, d]) => console.log(`${s} ${n}${d ? "  → " + d : ""}`));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
await sequelize.close();
process.exit(fails.length ? 1 : 0);
