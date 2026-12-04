// Phase 5A fixtures API end-to-end checks (run from the backend folder)
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { Team, User, sequelize } = backend("./models");

const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const j = (x) => JSON.stringify(x).slice(0, 400);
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
const captainIds = (
  await User.findAll({ attributes: ["id"], limit: 20, order: [["id", "ASC"]] })
).map((u) => u.id);

const makeTournament = async (label, format) => {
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
      startDate: "2027-04-10",
      endDate: "2027-04-20",
      registrationDeadline: "2027-04-05",
      entryFee: 0,
      minTeams: 2,
      maxTeams: 16,
      minSquadSize: 5,
      maxSquadSize: 12,
      venuePlaceId: venueId,
    },
  });
  await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  const g = await call("PUT", `/tournaments/${t.slug}/grounds`, {
    token: O,
    body: { grounds: [{ name: "Main ground" }, { name: "Turf 2" }] },
  });
  const full = (await call("GET", `/tournaments/${t.slug}`)).body.data;
  return {
    slug: t.slug,
    id: full.id,
    dbId: (
      await sequelize.query("SELECT id FROM tournaments WHERE uuid = ?", {
        replacements: [full.id],
        plain: true,
      })
    ).id,
    grounds: g.body.data,
  };
};
// Confirmed + locked teams straight in the DB (team creation is covered by the Phase 3 suite)
const addTeams = async (t, count, { locked = true, prefix = "T" } = {}) => {
  const teams = [];
  for (let i = 0; i < count; i += 1) {
    const team = await Team.create({
      tournamentId: t.dbId,
      name: `${prefix}eam ${i + 1}`,
      shortName: `${prefix}${i + 1}`.slice(0, 4).toUpperCase(),
      captainUserId: captainIds[i % captainIds.length],
      status: 4,
      source: 1,
      isSquadLocked: locked,
      confirmedAt: new Date(),
    });
    teams.push(team.uuid);
  }
  return teams;
};
const ids = (m) => [m.homeTeam?.id, m.awayTeam?.id];

// ---------- League ----------
const L = await makeTournament("League Cup", 1);
const leagueTeams = await addTeams(L, 5);
const unlocked = (await addTeams(L, 1, { locked: false, prefix: "U" }))[0];
let r = await call("GET", `/tournaments/${L.slug}`);
check(
  "match settings default from 7-a-side (20 / 5 / 2)",
  r.body.data.matchSettings.halfMinutes === 20 &&
    r.body.data.matchSettings.extraTimeHalfMinutes === 5 &&
    r.body.data.matchSettings.yellowCardNoticeThreshold === 2,
  j(r.body.data.matchSettings),
);
r = await call("PATCH", `/tournaments/${L.slug}`, {
  token: O,
  body: { halfMinutes: 25, yellowCardNoticeThreshold: 3 },
});
check(
  "organizer changes match settings",
  r.status === 200 &&
    r.body.data.matchSettings.halfMinutes === 25 &&
    r.body.data.matchSettings.yellowCardNoticeThreshold === 3,
  j(r.body),
);
r = await call("POST", `/tournaments/${L.slug}/fixtures`, { token: A.replace(/./, "x") });
check("generation needs a valid login", r.status === 401, j(r.body));
r = await call("POST", `/tournaments/${L.slug}/fixtures`, { token: O, body: {} });
let matches = r.body.data;
check("league 5 teams → 10 matches", r.status === 201 && matches.length === 10, j(r.body));
const pairs = new Set(matches.map((m) => ids(m).sort().join("|")));
check("every pair plays once", pairs.size === 10);
check(
  "unlocked team left out",
  matches.every((m) => !ids(m).includes(unlocked)),
);
r = await call("DELETE", `/teams/${leagueTeams[0]}`, { token: O });
check(
  "a team in the fixtures can't be removed",
  r.status === 409 && /Fixtures are already set/.test(r.body.message),
  j(r.body),
);
r = await call("DELETE", `/teams/${unlocked}`, { token: O });
check(
  "no team can be removed once fixtures exist (even outside them)",
  r.status === 409,
  j(r.body),
);
// A team withdrawn by other means (status change) can't kick off
await Team.update({ status: 6 }, { where: { uuid: leagueTeams[4] } });
await call("PATCH", `/tournaments/${L.slug}/status`, { token: O, body: { status: 3 } });
const blocked = matches.find((m) => ids(m).includes(leagueTeams[4]));
r = await call("POST", `/matches/${blocked.id}/periods`, { token: O, body: { period: 1 } });
check(
  "kick-off needs both teams still confirmed",
  r.status === 409 && /confirmed/.test(r.body.message),
  j(r.body),
);
await Team.update({ status: 4 }, { where: { uuid: leagueTeams[4] } });
check(
  "5 rounds, nobody twice in a round",
  new Set(matches.map((m) => m.roundNumber)).size === 5 &&
    [1, 2, 3, 4, 5].every((rn) => {
      const t = matches.filter((m) => m.roundNumber === rn).flatMap(ids);
      return new Set(t).size === t.length;
    }),
);
check(
  "match numbers 1..10 in play order",
  matches.map((m) => m.matchNumber).join() === "1,2,3,4,5,6,7,8,9,10" &&
    matches.every((m) => m.stage === 1 && m.status === 1),
);
r = await call("POST", `/tournaments/${L.slug}/fixtures`, { token: O, body: {} });
check(
  "regenerating without confirmation is refused",
  r.status === 409 && r.body.errors?.[0]?.field === "replace",
  j(r.body),
);
r = await call("POST", `/tournaments/${L.slug}/fixtures`, {
  token: O,
  body: { legs: 2, replace: true },
});
check(
  "double round robin → 20 matches",
  r.status === 201 && r.body.data.length === 20,
  j(r.body).slice(0, 100),
);
r = await call("POST", `/tournaments/${L.slug}/fixtures`, { token: O, body: { replace: true } });
matches = r.body.data;

// Scheduling
r = await call("POST", `/tournaments/${L.slug}/schedule`, {
  token: O,
  body: { startDate: "2027-04-10", firstKickoff: "09:00", lastKickoff: "12:00", slotMinutes: 60 },
});
check(
  "auto-schedule places all 10 matches",
  r.status === 200 && r.body.data.scheduledCount === 10 && r.body.data.unscheduledCount === 0,
  j(r.body),
);
matches = (await call("GET", `/tournaments/${L.slug}/matches`)).body.data;
const dur = (25 * 2 + 15) * 60000;
const clash = matches.some((a) =>
  matches.some(
    (b) =>
      a.id !== b.id &&
      Math.abs(new Date(a.scheduledAt) - new Date(b.scheduledAt)) < dur &&
      (a.ground.id === b.ground.id || ids(a).some((t) => ids(b).includes(t))),
  ),
);
check(
  "no ground or team overlaps after auto-schedule",
  !clash && matches.every((m) => m.scheduledAt && m.ground),
);
const lastOf = (rn) =>
  Math.max(...matches.filter((m) => m.roundNumber === rn).map((m) => new Date(m.scheduledAt)));
const firstOf = (rn) =>
  Math.min(...matches.filter((m) => m.roundNumber === rn).map((m) => new Date(m.scheduledAt)));
check(
  "rounds are played in order",
  [2, 3, 4, 5].every((rn) => firstOf(rn) > lastOf(rn - 1)),
);
check(
  "first kick-off 09:00 IST",
  new Date(matches[0].scheduledAt).toISOString() === "2027-04-10T03:30:00.000Z",
  matches[0].scheduledAt,
);
r = await call("POST", `/tournaments/${L.slug}/schedule`, {
  token: O,
  body: { startDate: "2027-04-10", firstKickoff: "12:00", lastKickoff: "09:00", slotMinutes: 60 },
});
check(
  "bad time window rejected",
  r.status === 400 && r.body.errors[0].field === "lastKickoff",
  j(r.body),
);

// Manual edits and clashes
const [m1, m2] = matches;
const sameGround = matches.find(
  (m) => m.id !== m1.id && m.ground.id === m1.ground.id && !ids(m).some((t) => ids(m1).includes(t)),
);
r = await call("PATCH", `/matches/${sameGround.id}`, {
  token: O,
  body: { scheduledAt: m1.scheduledAt },
});
check(
  "same ground at the same time is blocked",
  r.status === 409 && r.body.errors.some((e) => e.field === "groundId"),
  j(r.body),
);
const sharesTeam = matches.find((m) => m.id !== m1.id && ids(m).some((t) => ids(m1).includes(t)));
const otherGround = L.grounds.find((g) => g.id !== m1.ground.id).id;
r = await call("PATCH", `/matches/${sharesTeam.id}`, {
  token: O,
  body: { scheduledAt: m1.scheduledAt, groundId: otherGround },
});
check(
  "same team at the same time is blocked",
  r.status === 409 && r.body.errors.some((e) => e.field === "scheduledAt"),
  j(r.body),
);
const later = new Date(new Date(m1.scheduledAt).getTime() + 5 * 3600000).toISOString();
r = await call("PATCH", `/matches/${sharesTeam.id}`, {
  token: O,
  body: { scheduledAt: later, groundId: otherGround },
});
check(
  "same team later that day → saved with a warning",
  r.status === 200 &&
    r.body.data.warnings.some((w) => w.type === "same_day") &&
    r.body.data.match.scheduledAt === later,
  j(r.body),
);
r = await call("PATCH", `/matches/${m2.id}`, { token: O, body: { homeTeamId: unlocked } });
check(
  "unlocked team can't be put in a match",
  r.status === 400 && r.body.errors[0].field === "homeTeamId",
  j(r.body),
);
r = await call("PATCH", `/matches/${m2.id}`, { token: O, body: { homeTeamId: m2.awayTeam.id } });
check("a team can't play itself", r.status === 400, j(r.body));
r = await call("PATCH", `/matches/${m2.id}`, { token: O, body: { scheduledAt: null } });
check(
  "kick-off can be cleared (Time TBA)",
  r.status === 200 && r.body.data.match.scheduledAt === null,
  j(r.body),
);
r = await call("POST", `/tournaments/${L.slug}/matches`, {
  token: O,
  body: {
    homeTeamId: leagueTeams[0],
    awayTeamId: leagueTeams[1],
    roundName: "Friendly",
    groundId: L.grounds[0].id,
    scheduledAt: "2027-04-15T10:00:00+05:30",
  },
});
check(
  "organizer adds a single match (next number)",
  r.status === 201 &&
    r.body.data.match.matchNumber === 11 &&
    r.body.data.match.roundName === "Friendly" &&
    r.body.data.match.stage === 1,
  j(r.body),
);
const extra = r.body.data.match.id;
r = await call("GET", `/matches/${extra}`);
check(
  "public match detail with tournament and settings",
  r.status === 200 &&
    r.body.data.tournament.slug === L.slug &&
    r.body.data.settings.halfMinutes === 25 &&
    r.body.data.ground.name === "Main ground",
  j(r.body),
);
r = await call("DELETE", `/matches/${extra}`, { token: O });
check("organizer deletes a not-started match", r.status === 200);
r = await call("GET", `/tournaments/${L.slug}/matches?teamId=${leagueTeams[0]}`);
check("filter by team → 4 matches", r.body.data.length === 4, j(r.body).slice(0, 80));
r = await call("GET", `/tournaments/${L.slug}/matches?date=2027-04-10`);
check(
  "filter by date",
  r.status === 200 &&
    r.body.data.length > 0 &&
    r.body.data.every(
      (m) =>
        m.scheduledAt &&
        new Date(m.scheduledAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) ===
          "2027-04-10",
    ),
  j(r.body).slice(0, 120),
);
const P = await login(
  `akash${(await User.findOne({ where: { accountRole: 4, accountStatus: 3 }, order: [["id", "DESC"]] })).email.replace(/^akash/, "")}`.includes(
    "@",
  )
    ? (await User.findOne({ where: { accountRole: 4, accountStatus: 3 }, order: [["id", "DESC"]] }))
        .email
    : "",
  "Pass1234",
).catch(() => null);
if (P) {
  r = await call("POST", `/tournaments/${L.slug}/fixtures`, { token: P, body: { replace: true } });
  check("a player can't generate fixtures", r.status === 403, j(r.body));
  r = await call("PATCH", `/matches/${m1.id}`, { token: P, body: { scheduledAt: null } });
  check("a player can't edit a match", r.status === 403, j(r.body));
}

// ---------- Knockout ----------
const K = await makeTournament("Knockout Cup", 2);
await addTeams(K, 6, { prefix: "K" });
r = await call("POST", `/tournaments/${K.slug}/fixtures`, { token: O, body: { thirdPlace: true } });
matches = r.body.data;
const byRound = (rn) => matches.filter((m) => m.roundNumber === rn && !m.isThirdPlace);
check(
  "6-team knockout: 2 QF (2 byes), 2 SF, 3rd place, final",
  r.status === 201 &&
    byRound(1).length === 2 &&
    byRound(2).length === 2 &&
    byRound(3).length === 1 &&
    matches.filter((m) => m.isThirdPlace).length === 1,
  j(matches.map((m) => [m.roundNumber, m.roundName, m.isThirdPlace])),
);
check(
  "round names",
  byRound(1)[0].roundName === "Quarter-final" &&
    byRound(2)[0].roundName === "Semi-final" &&
    byRound(3)[0].roundName === "Final",
);
check(
  "bye teams placed straight into the semi-finals",
  byRound(2).every((m) => (m.homeTeam ? 1 : 0) + (m.awayTeam ? 1 : 0) === 1),
);
check(
  "QF winners linked to semi-final slots",
  byRound(1).every((m) => m.nextMatch && byRound(2).some((s) => s.id === m.nextMatch.id)) &&
    byRound(2).every((s) =>
      [s.homePlaceholder, s.awayPlaceholder].filter(Boolean)[0]?.startsWith("Winner of M"),
    ),
);
const third = matches.find((m) => m.isThirdPlace);
check(
  "third place fed by semi-final losers",
  third.homePlaceholder === `Loser of M${byRound(2)[0].matchNumber}` &&
    third.awayPlaceholder === `Loser of M${byRound(2)[1].matchNumber}`,
  j(third),
);
r = await call("GET", `/tournaments/${K.slug}/bracket`);
check(
  "bracket groups rounds + third place",
  r.status === 200 &&
    r.body.data.rounds.map((x) => x.name).join() === "Quarter-final,Semi-final,Final" &&
    r.body.data.thirdPlace?.isThirdPlace,
  j(r.body),
);
r = await call("GET", `/tournaments/${K.slug}/groups`, { token: O });
r = await call("POST", `/tournaments/${K.slug}/group-draw`, { token: O, body: { groupsCount: 2 } });
check("knockout format has no groups", r.status === 400, j(r.body));

// ---------- Groups + knockout ----------
const G = await makeTournament("Group KO Cup", 4);
await addTeams(G, 8, { prefix: "G" });
r = await call("POST", `/tournaments/${G.slug}/fixtures`, { token: O, body: {} });
check("groups required before generating", r.status === 400, j(r.body));
r = await call("POST", `/tournaments/${G.slug}/group-draw`, { token: O, body: { groupsCount: 2 } });
check(
  "group+knockout needs qualifiers",
  r.status === 400 && r.body.errors[0].field === "qualifiersPerGroup",
  j(r.body),
);
r = await call("POST", `/tournaments/${G.slug}/group-draw`, {
  token: O,
  body: { groupsCount: 2, qualifiersPerGroup: 5 },
});
check("qualifiers can't exceed group size", r.status === 400, j(r.body));
r = await call("POST", `/tournaments/${G.slug}/group-draw`, {
  token: O,
  body: { groupsCount: 2, qualifiersPerGroup: 2 },
});
let groups = r.body.data;
check(
  "draw: 2 groups of 4, nothing unassigned",
  r.status === 200 &&
    groups.groups.map((g) => `${g.name}${g.teams.length}`).join() === "A4,B4" &&
    groups.unassignedTeams.length === 0 &&
    groups.qualifiersPerGroup === 2,
  j(r.body),
);
// Move one team from A to B and back via PUT (balanced again)
const [ga, gb] = groups.groups;
r = await call("PUT", `/tournaments/${G.slug}/groups`, {
  token: O,
  body: {
    qualifiersPerGroup: 2,
    groups: [
      { name: "A", teamIds: [...ga.teams.slice(1).map((t) => t.id), gb.teams[0].id] },
      { name: "B", teamIds: [ga.teams[0].id, ...gb.teams.slice(1).map((t) => t.id)] },
    ],
  },
});
check(
  "organizer swaps teams between groups",
  r.status === 200 && r.body.data.groups[1].teams.some((t) => t.id === ga.teams[0].id),
  j(r.body),
);
groups = r.body.data;
r = await call("PUT", `/tournaments/${G.slug}/groups`, {
  token: O,
  body: {
    qualifiersPerGroup: 2,
    groups: [
      { name: "A", teamIds: groups.groups[0].teams.map((t) => t.id) },
      { name: "B", teamIds: groups.groups[0].teams.slice(0, 1).map((t) => t.id) },
    ],
  },
});
check("a team can't be in two groups", r.status === 400, j(r.body));
r = await call("POST", `/tournaments/${G.slug}/fixtures`, {
  token: O,
  body: { thirdPlace: false },
});
matches = r.body.data;
const groupMatches = matches.filter((m) => m.stage === 2);
const ko = matches.filter((m) => m.stage === 3);
check(
  "12 group matches + 2 semis + final",
  r.status === 201 && groupMatches.length === 12 && ko.length === 3,
  j(matches.map((m) => [m.stage, m.roundName])),
);
check(
  "group matches stay inside their group",
  groupMatches.every((m) => {
    const g = groups.groups.find((x) => x.id === m.group.id);
    return ids(m).every((t) => g.teams.some((x) => x.id === t));
  }),
);
const semis = ko.filter((m) => m.roundName === "Semi-final");
check(
  "crossover placeholders A1 v B2, B1 v A2",
  semis.map((m) => `${m.homePlaceholder} v ${m.awayPlaceholder}`).join(" | ") ===
    "Group A winner v Group B runner-up | Group B winner v Group A runner-up",
  j(semis.map((m) => [m.homePlaceholder, m.awayPlaceholder])),
);
check(
  "knockout rounds follow group rounds",
  Math.min(...ko.map((m) => m.roundNumber)) ===
    Math.max(...groupMatches.map((m) => m.roundNumber)) + 1,
);
r = await call("POST", `/tournaments/${G.slug}/group-draw`, {
  token: O,
  body: { groupsCount: 2, qualifiersPerGroup: 2 },
});
check("groups locked while fixtures exist", r.status === 409, j(r.body));
r = await call("GET", `/tournaments/${G.slug}/groups`);
check(
  "public sees groups without the manager lists",
  r.status === 200 && r.body.data.groups.length === 2 && r.body.data.eligibleTeams === undefined,
  j(r.body).slice(0, 100),
);
r = await call("DELETE", `/tournaments/${G.slug}/fixtures`, { token: O });
check(
  "organizer deletes all fixtures",
  r.status === 200 && (await call("GET", `/tournaments/${G.slug}/matches`)).body.data.length === 0,
);
r = await call("POST", `/tournaments/${G.slug}/group-draw`, {
  token: O,
  body: { groupsCount: 4, qualifiersPerGroup: 1 },
});
check(
  "redraw after deleting fixtures (4 groups of 2)",
  r.status === 200 && r.body.data.groups.every((g) => g.teams.length === 2),
  j(r.body),
);
r = await call("POST", `/tournaments/${G.slug}/fixtures`, {
  token: O,
  body: {
    schedule: {
      startDate: "2027-04-12",
      firstKickoff: "08:00",
      lastKickoff: "18:00",
      slotMinutes: 70,
    },
  },
});
check(
  "generate + schedule in one go (4 group matches + SF + F)",
  r.status === 201 && r.body.data.length === 7 && r.body.data.every((m) => m.scheduledAt),
  j(r.body.data.map((m) => [m.roundName, m.scheduledAt])),
);

// ---------- Groups + round robin ----------
const R = await makeTournament("Group League Cup", 3);
await addTeams(R, 7, { prefix: "R" });
r = await call("POST", `/tournaments/${R.slug}/group-draw`, { token: O, body: { groupsCount: 4 } });
check(
  "too many groups for the teams",
  r.status === 400 && r.body.errors[0].field === "groupsCount",
  j(r.body),
);
r = await call("POST", `/tournaments/${R.slug}/group-draw`, { token: O, body: { groupsCount: 2 } });
check(
  "7 teams → groups of 4 and 3",
  r.status === 200 &&
    r.body.data.groups
      .map((g) => g.teams.length)
      .sort()
      .join() === "3,4" &&
    r.body.data.qualifiersPerGroup === null,
  j(r.body),
);
r = await call("POST", `/tournaments/${R.slug}/fixtures`, { token: O, body: {} });
check(
  "group league → 6 + 3 matches, no knockout",
  r.status === 201 && r.body.data.length === 9 && r.body.data.every((m) => m.stage === 2),
  j(r.body).slice(0, 100),
);
r = await call("GET", `/tournaments/${R.slug}/bracket`);
check("no bracket for group league", r.body.data.rounds.length === 0);

const fails = results.filter((x) => x[0] === "FAIL");
results.forEach(([s, n, d]) => console.log(`${s} ${n}${d ? "  → " + d : ""}`));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
await sequelize.close();
process.exit(fails.length ? 1 : 0);
