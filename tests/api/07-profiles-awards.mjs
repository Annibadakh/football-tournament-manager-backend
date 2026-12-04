import os from "node:os";
import path from "node:path";
// Phase 7 profiles, stats, awards, directory and PDF exports end-to-end checks
import fs from "node:fs";
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { Team, TeamMember, User, sequelize } = backend("./models");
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
const raw = async (path) => {
  const res = await fetch(API + path);
  return {
    status: res.status,
    type: res.headers.get("content-type"),
    disposition: res.headers.get("content-disposition"),
    bytes: Buffer.from(await res.arrayBuffer()),
  };
};
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const run = Date.now().toString().slice(-6);
const tag = run.replace(/\d/g, (d) => "abcdefghij"[d]);
let phoneSeq = 100;
const makePlayer = async (first, positions, extra = {}) => {
  const fullName = `${first} ${tag[0].toUpperCase()}${tag.slice(1)}`;
  const email = `${first.toLowerCase()}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName, email, password: "Pass1234" },
  });
  await sleep(250);
  const otp = [
    ...strip(fs.readFileSync(LOG, "utf8")).matchAll(
      new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g"),
    ),
  ].at(-1)[1];
  await call("POST", "/auth/email-verification", {
    token: r.body.data.accessToken,
    body: { otp, phone: `8${run}${phoneSeq++}`.slice(0, 10) },
  });
  const token = await login(email, "Pass1234");
  await call("PUT", "/me/positions", {
    token,
    body: { positions: positions.map((id, i) => ({ positionId: id, isPrimary: i === 0 })) },
  });
  if (Object.keys(extra).length) await call("PATCH", "/me", { token, body: extra });
  const user = await User.findOne({ where: { email } });
  return { email, token, user, id: user.uuid, fullName };
};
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
      startDate: "2026-11-27",
      endDate: "2026-11-29",
      registrationDeadline: "2026-11-26",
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
  return {
    slug: t.slug,
    dbId: (
      await sequelize.query("SELECT id FROM tournaments WHERE slug = ?", {
        replacements: [t.slug],
        plain: true,
      })
    ).id,
  };
};
const addTeam = async (t, name, shortName, players) => {
  const team = await Team.create({
    tournamentId: t.dbId,
    name: `${name} ${tag}`,
    shortName,
    captainUserId: players[0].user.id,
    status: 4,
    source: 1,
    isSquadLocked: true,
    confirmedAt: new Date(),
  });
  for (const [k, p] of players.entries())
    await TeamMember.create({
      teamId: team.id,
      tournamentId: t.dbId,
      userId: p.user.id,
      positionId: 4 - k,
      jerseyNumber: k + 9,
      isCaptain: k === 0,
      status: 2,
      joinedAt: new Date(),
    });
  return team.uuid;
};
const period = (m, p) => call("POST", `/matches/${m}/periods`, { token: O, body: { period: p } });
const play = async (m, goals, result = {}) => {
  for (const p of [1, 2, 3, 4]) await period(m, p);
  for (const [teamId, playerId, assistId] of goals)
    await call("POST", `/matches/${m}/events`, {
      token: O,
      body: { type: 1, teamId, playerId, ...(assistId && { assistId }) },
    });
  return call("POST", `/matches/${m}/result`, { token: O, body: result });
};

// Players: A1 scorer (city, dob, bio), A2 assister, B1, C1, D1, D2 + an unverified-style check later
const A1 = await makePlayer("Aarav", [4, 3], {
  cityPlaceId: cityId,
  dateOfBirth: "2000-01-15",
  bio: "Left-footed striker from Kopargaon.",
});
const A2 = await makePlayer("Aditya", [3]);
const B1 = await makePlayer("Bharat", [4]);
const B2 = await makePlayer("Bunty", [2]);
const C1 = await makePlayer("Chirag", [3]);
const C2 = await makePlayer("Chetas", [1]);
const D1 = await makePlayer("Dhruv", [4]);
const D2 = await makePlayer("Dinesh", [1]);

// ================= Knockout tournament =================
const K = await makeTournament("Awards Cup", 2);
const tA = await addTeam(K, "Kings", "KNG", [A1, A2]);
const tB = await addTeam(K, "Bulls", "BUL", [B1, B2]);
const tC = await addTeam(K, "Cobras", "COB", [C1, C2]);
const tD = await addTeam(K, "Dragons", "DRG", [D1, D2]);
let r = await call("POST", `/tournaments/${K.slug}/fixtures`, {
  token: O,
  body: { thirdPlace: true },
});
await call("PATCH", `/tournaments/${K.slug}/status`, { token: O, body: { status: 3 } });
const byTeams = (ms, x, y) =>
  ms.find((m) => [m.homeTeam?.id, m.awayTeam?.id].sort().join() === [x, y].sort().join());
let matches = (await call("GET", `/tournaments/${K.slug}/matches`)).body.data;
const semis = matches.filter((m) => m.roundName === "Semi-final");
// Pair the semis the way the draw made them
const pairs = semis.map((m) => [m.homeTeam.id, m.awayTeam.id]);
const playerFor = { [tA]: [A1, A2], [tB]: [B1, B2], [tC]: [C1, C2], [tD]: [D1, D2] };
const semiWinner = {};
for (const semi of semis) {
  const [h, a] = [semi.homeTeam.id, semi.awayTeam.id];
  if ([h, a].includes(tA)) {
    const other = h === tA ? a : h;
    r = await play(
      semi.id,
      [
        [tA, A1.id, A2.id],
        [tA, A1.id, A2.id],
      ],
      { potmPlayerId: A1.id },
    );
    semiWinner[semi.id] = tA;
    semiWinner.loserA = other;
  } else {
    // 1–1 → penalties to the team that isn't Kings' opponent pool: choose home
    r = await play(
      semi.id,
      [
        [h, playerFor[h][0].id],
        [a, playerFor[a][0].id],
      ],
      { decidedBy: 3, winnerTeamId: a },
    );
    semiWinner[semi.id] = a;
    semiWinner.loserOther = h;
  }
}
check("semis played", r.status === 200, j(r.body));
matches = (await call("GET", `/tournaments/${K.slug}/matches`)).body.data;
const final = matches.find((m) => m.roundName === "Final");
const third = matches.find((m) => m.isThirdPlace);
const finalist = final.homeTeam.id === tA ? final.awayTeam.id : final.homeTeam.id;
r = await play(third.id, [[third.homeTeam.id, playerFor[third.homeTeam.id][0].id]]);
const thirdWinner = third.homeTeam.id;
r = await play(final.id, [[tA, A1.id]], { potmPlayerId: A1.id });
check("final played", r.status === 200 && r.body.data.winnerTeamId === tA, j(r.body));

r = await call("GET", `/tournaments/${K.slug}/exports/summary.pdf`);
check(
  "summary refused before completion (JSON error, not PDF)",
  r.status === 409 && r.body.message.includes("completed"),
  j(r.body),
);
r = await call("PATCH", `/tournaments/${K.slug}/status`, { token: O, body: { status: 4 } });
check("tournament completed", r.status === 200 && r.body.data.status === 4, j(r.body));
r = await call("GET", `/tournaments/${K.slug}/awards`);
const awards = r.body.data;
const awardOf = (type) => awards.filter((a) => a.type === type);
check(
  "Champion = Kings, Runner-up = other finalist, Third = third-place winner",
  awardOf(1)[0]?.team.id === tA &&
    awardOf(2)[0]?.team.id === finalist &&
    awardOf(3)[0]?.team.id === thirdWinner,
  j(awards.map((a) => [a.type, a.team?.name])),
);
check(
  "Golden Boot: Aarav with 3",
  awardOf(5).length === 1 && awardOf(5)[0].player.id === A1.id && awardOf(5)[0].value === 3,
  j(awardOf(5)),
);
check(
  "Most assists: Aditya with 2",
  awardOf(6)[0]?.player.id === A2.id && awardOf(6)[0].value === 2,
  j(awardOf(6)),
);
check(
  "Most POTM: Aarav with 2",
  awardOf(7)[0]?.player.id === A1.id && awardOf(7)[0].value === 2 && awardOf(7)[0].team.id === tA,
  j(awardOf(7)),
);
check(
  "all automatic",
  awards.every((a) => a.isAutomatic),
);

// Custom awards
r = await call("POST", `/tournaments/${K.slug}/awards`, {
  token: O,
  body: { title: "Best goalkeeper", playerId: D2.id },
});
const custom = r.body.data;
check(
  "organizer adds Best goalkeeper (team from squad)",
  r.status === 201 && custom.player.id === D2.id && custom.team.id === tD && !custom.isAutomatic,
  j(r.body),
);
r = await call("POST", `/tournaments/${K.slug}/awards`, {
  token: O,
  body: { title: "Fair play", teamId: tC },
});
check(
  "organizer adds a team award",
  r.status === 201 && r.body.data.team.id === tC && r.body.data.player === null,
  j(r.body),
);
r = await call("POST", `/tournaments/${K.slug}/awards`, {
  token: O,
  body: { title: "Both", teamId: tC, playerId: D2.id },
});
check("player or team, not both", r.status === 400);
r = await call("POST", `/tournaments/${K.slug}/awards`, {
  token: O,
  body: { title: "Outsider", playerId: (await makePlayer("Omkar", [2])).id },
});
check(
  "award needs a player from the squads",
  r.status === 400 && r.body.errors[0].field === "playerId",
  j(r.body),
);
r = await call("POST", `/tournaments/${K.slug}/awards`, {
  token: A1.token,
  body: { title: "Self award", playerId: A1.id },
});
check("players can't add awards", r.status === 403);
r = await call("DELETE", `/awards/${awardOf(1)[0].id}`, { token: O });
check("automatic awards can't be removed", r.status === 409);

// Profile
r = await call("GET", `/players/${A1.id}`);
const prof = r.body.data;
check(
  "profile: name, city, age, bio, positions",
  r.status === 200 &&
    prof.fullName === A1.fullName &&
    prof.city?.name &&
    prof.age >= 25 &&
    prof.bio.includes("striker") &&
    prof.positions[0].isPrimary &&
    prof.positions.length === 2,
  j(prof),
);
check(
  "profile hides email, phone and date of birth",
  !JSON.stringify(prof).includes("@") &&
    !("phone" in prof) &&
    !("dateOfBirth" in prof) &&
    !JSON.stringify(prof).includes("2000-01-15"),
  j(prof),
);
check(
  "career totals: 2 played, 2 wins, 3 goals, 2 POTM",
  prof.totals.matches === 2 &&
    prof.totals.wins === 2 &&
    prof.totals.goals === 3 &&
    prof.totals.potm === 2 &&
    prof.totals.assists === 0,
  j(prof.totals),
);
check(
  "history row for the tournament",
  prof.history.length === 1 &&
    prof.history[0].team.id === tA &&
    prof.history[0].tournament.slug === K.slug &&
    prof.history[0].isCaptain &&
    prof.history[0].stats.goals === 3,
  j(prof.history),
);
check(
  "profile awards: Champion (team), Golden Boot, Most POTM",
  ["Champion", "Golden Boot", "Most Player of the Match"].every((t) =>
    prof.awards.some((a) => a.title === t),
  ),
  j(prof.awards.map((a) => a.title)),
);
r = await call("GET", `/players/${D2.id}`);
const dragonsTeamAwards = awards
  .filter((a) => [1, 2, 3].includes(a.type) && a.team.id === tD)
  .map((a) => a.title);
check(
  "goalkeeper profile: custom award + their team's placing (if any)",
  r.body.data.awards.some((a) => a.title === "Best goalkeeper") &&
    dragonsTeamAwards.every((t) => r.body.data.awards.some((a) => a.title === t)),
  j([r.body.data.awards.map((a) => a.title), dragonsTeamAwards]),
);
check(
  "a squad member who never scored still has matches played",
  r.body.data.totals.matches === 2 && r.body.data.totals.goals === 0,
  j(r.body.data.totals),
);
r = await call(
  "GET",
  `/players/${(await User.findOne({ where: { email: "owner@maidaan.test" } })).uuid}`,
);
check("admins have no public profile", r.status === 404);
const guest = await User.create({
  fullName: "Guest Gopal",
  email: `guest${run}@maidaan.test`,
  accountRole: 4,
  accountStatus: 1,
});
r = await call("GET", `/players/${guest.uuid}`);
check("guests have no public profile", r.status === 404, j(r.body));

// Team stats
r = await call("GET", `/teams/${tA}/stats`);
check(
  "team stats: 2 played, 2 won, 3–0 goals, Champion, top scorer",
  r.status === 200 &&
    r.body.data.record.played === 2 &&
    r.body.data.record.won === 2 &&
    r.body.data.record.goalsFor === 3 &&
    r.body.data.record.goalsAgainst === 0 &&
    r.body.data.awards.some((a) => a.title === "Champion") &&
    r.body.data.topScorers[0].player.id === A1.id &&
    r.body.data.topScorers[0].goals === 3,
  j(r.body),
);

// Directory
r = await call("GET", `/players?search=${encodeURIComponent(tag)}`);
check(
  "public directory search (no login)",
  r.status === 200 && r.body.data.length >= 8 && !JSON.stringify(r.body.data).includes("@"),
  j(r.body).slice(0, 200),
);
r = await call("GET", `/players?search=${encodeURIComponent(tag)}&positionId=1`);
check(
  "filter by position (goalkeepers)",
  r.body.data.length === 2 && r.body.data.every((p) => p.positions.some((x) => x.id === 1)),
  j(r.body.data.map((p) => p.fullName)),
);
r = await call("GET", `/players?search=${encodeURIComponent(tag)}&cityId=${cityId}`);
check(
  "filter by city",
  r.body.data.length === 1 && r.body.data[0].id === A1.id,
  j(r.body.data.map((p) => p.fullName)),
);
r = await call("GET", `/players?search=${encodeURIComponent(tag)}&page=1&pageSize=3`);
check("directory is paginated", r.body.data.length === 3 && r.body.meta.total >= 8, j(r.body.meta));

// PDFs
for (const kind of ["standings", "fixtures", "summary"]) {
  const pdf = await raw(`/tournaments/${K.slug}/exports/${kind}.pdf`);
  fs.writeFileSync(path.join(os.tmpdir(), `maidaan-p7-${kind}.pdf`), pdf.bytes);
  check(
    `${kind} PDF`,
    pdf.status === 200 &&
      pdf.type === "application/pdf" &&
      pdf.bytes.subarray(0, 5).toString() === "%PDF-" &&
      pdf.disposition.startsWith("inline"),
    `${pdf.status} ${pdf.type}`,
  );
}
r = await raw(`/tournaments/${K.slug}/exports/fixtures.pdf?download=1`);
check(
  "download as attachment",
  r.disposition.startsWith("attachment") && r.disposition.includes("fixtures-results.pdf"),
  r.disposition,
);
r = await raw(`/tournaments/${K.slug}/exports/other.pdf`);
check("unknown export rejected", r.status === 400);

// ================= League completion =================
const L = await makeTournament("League Awards", 1);
const P = await Promise.all(["Lalit", "Laxman", "Lokesh"].map((n, i) => makePlayer(n, [i + 2])));
const lt = [];
for (const [i, p] of P.entries()) lt.push(await addTeam(L, `Leaguers ${i + 1}`, `LG${i + 1}`, [p]));
await call("POST", `/tournaments/${L.slug}/fixtures`, { token: O, body: {} });
await call("PATCH", `/tournaments/${L.slug}/status`, { token: O, body: { status: 3 } });
matches = (await call("GET", `/tournaments/${L.slug}/matches`)).body.data;
await period(matches[0].id, 1);
r = await call("PATCH", `/tournaments/${L.slug}/status`, { token: O, body: { status: 4 } });
check("can't complete with a live match", r.status === 409, j(r.body));
await call("POST", `/matches/${matches[0].id}/cancellation`, { token: O });
// Leaguers 1 wins both their matches by walkover; the other match is a forfeit
for (const m of matches.slice(1)) {
  const winner = [m.homeTeam.id, m.awayTeam.id].includes(lt[0]) ? lt[0] : m.homeTeam.id;
  await call("POST", `/matches/${m.id}/walkover`, {
    token: O,
    body: { type: "walkover", winnerTeamId: winner },
  });
}
r = await call("PATCH", `/tournaments/${L.slug}/status`, { token: O, body: { status: 4 } });
r = await call("GET", `/tournaments/${L.slug}/awards`);
const table = (await call("GET", `/tournaments/${L.slug}/standings`)).body.data.tables[0].rows;
check(
  "league: champion is the table leader",
  r.body.data.find((a) => a.type === 1)?.team.id === table[0].team.id,
  j([r.body.data.map((a) => [a.type, a.team?.name]), table.map((x) => [x.team.name, x.points])]),
);
check("no Golden Boot when nobody scored", !r.body.data.some((a) => a.type === 5));

const fails = results.filter((x) => x[0] === "FAIL");
results.forEach(([s, n, d]) => console.log(`${s} ${n}${d ? "  → " + d : ""}`));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
await sequelize.close();
process.exit(fails.length ? 1 : 0);
