// Phase 3 teams/squads/staff API end-to-end checks
import fs from "node:fs";
import { signIn } from "./lib/signIn.mjs";
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const logText = () => strip(fs.readFileSync(LOG, "utf8"));
const lastMatch = (re) => [...logText().matchAll(re)].at(-1)?.[1];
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

// Same names can repeat across test runs: look through every result page, as a user would
const findAcrossPages = async (path, id, options = {}) => {
  for (let page = 1; page <= 50; page += 1) {
    const sep = path.includes("?") ? "&" : "?";
    const res = await call("GET", `${path}${sep}page=${page}&pageSize=100`, options);
    const hit = res.body?.data?.find((item) => item.id === id);
    if (hit || !res.body?.data?.length || page * 100 >= (res.body.meta?.total ?? 0))
      return { res, hit };
  }
  return { res: null, hit: null };
};

const j = (x) => JSON.stringify(x).slice(0, 350);
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const run = Date.now().toString().slice(-7);
let phoneSeq = 0;
const nextPhone = () => `7${run}${String(phoneSeq++).padStart(2, "0")}`.slice(0, 10);

// Verified player with positions (positionIds[0] primary)
const makePlayer = async (name, positionIds) => {
  const email = `${name.toLowerCase().replace(/\s/g, "")}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName: name, email, password: "Pass1234" },
  });
  const token = r.body.data.accessToken;
  await sleep(200);
  const otp =
    lastMatch(new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g")) ??
    lastMatch(/verification code is (\d{6})/g);
  const v = await call("POST", "/auth/email-verification", {
    token,
    body: { otp, phone: nextPhone() },
  });
  await call("PUT", "/me/positions", {
    token,
    body: { positions: positionIds.map((id, i) => ({ positionId: id, isPrimary: i === 0 })) },
  });
  return { email, token, id: v.body.data.id, name };
};
const inviteTokenFor = (email) =>
  lastMatch(new RegExp(`to: "${email}"[\\s\\S]*?/invites/([A-Za-z0-9_-]+)`, "g"));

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
const makeTournament = async (name, fee, maxTeams) => {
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
      gameFormatId: cats.gameFormats[0].id,
      ageGroupId: cats.ageGroups[0].id,
      genderCategoryId: cats.genderCategories[0].id,
      startDate: "2027-02-10",
      endDate: "2027-02-12",
      registrationDeadline: "2027-02-05",
      entryFee: fee,
      minTeams: 2,
      maxTeams,
      minSquadSize: 5,
      maxSquadSize: 7,
      venuePlaceId: venueId,
    },
  });
  const r = await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  return r.body.data.slug;
};
const FREE = await makeTournament(`Free Cup ${run}`, 0, 2);
const PAID = await makeTournament(`Paid Cup ${run}`, 500, 8);
check("setup tournaments", FREE && PAID);

const [p1, p2, p3, p4, p5, p6, p7, p8] = [];
const players = [];
for (const [n, pos] of [
  ["Pavan One", [4]],
  ["Pratik Two", [4, 3]],
  ["Prem Three", [2]],
  ["Pankaj Four", [3, 2]],
  ["Parth Five", [1]],
  ["Piyush Six", [2]],
  ["Pranav Seven", [3]],
  ["Pradip Eight", [4]],
])
  players.push(await makePlayer(n, pos));
const [P1, P2, P3, P4, P5, P6, P7, P8] = players;
check(
  "8 verified players created",
  players.every((p) => p.id && p.token),
);

// --- Requests ---
let r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P1.token,
  body: { name: "Kopargaon FC", shortName: "kfc", jerseyNumber: 9, positionId: 4 },
});
check(
  "player requests team (pending, short name uppercased)",
  r.status === 201 &&
    r.body.data.status === 1 &&
    r.body.data.shortName === "KFC" &&
    r.body.data.requestNumber === 1,
  j(r.body),
);
const req1 = r.body.data.id;
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P1.token,
  body: { name: "Another", shortName: "ANO", jerseyNumber: 9, positionId: 4 },
});
check(
  "second request while pending blocked (already in a team)",
  r.status === 400 && r.body.errors[0].field === "captain",
  j(r.body),
);
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P3.token,
  body: { name: "Rahata Rangers", shortName: "RR", jerseyNumber: 4, positionId: 4 },
});
check(
  "request with position not in profile rejected",
  r.status === 400 && r.body.errors[0].field === "positionId",
  j(r.body),
);
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: O,
  body: { name: "Org Team", shortName: "ORG", jerseyNumber: 1, positionId: 4 },
});
check("organizer can't request as captain", r.status === 403);
r = await call("GET", `/tournaments/${FREE}/teams`);
check("public doesn't see pending requests", r.status === 200 && r.body.data.length === 0);
r = await call("GET", `/tournaments/${FREE}/teams`, { token: O });
check("organizer sees requests", r.body.data.length === 1 && r.body.data[0].requestNumber === 1);
r = await call("PATCH", `/teams/${req1}/review`, {
  token: P2.token,
  body: { decision: "approve" },
});
check("non-manager can't review", r.status === 403);
r = await call("PATCH", `/teams/${req1}/review`, {
  token: O,
  body: { decision: "reject", reason: "Squad list incomplete" },
});
check(
  "organizer rejects with reason",
  r.status === 200 &&
    r.body.data.status === 2 &&
    r.body.data.rejectionReason === "Squad list incomplete",
  j(r.body),
);
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P1.token,
  body: { name: "Kopargaon FC", shortName: "KFC", jerseyNumber: 9, positionId: 4 },
});
check(
  "second request allowed after rejection",
  r.status === 201 && r.body.data.requestNumber === 2,
  j(r.body),
);
await call("PATCH", `/teams/${r.body.data.id}/review`, { token: O, body: { decision: "reject" } });
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P1.token,
  body: { name: "Kopargaon FC", shortName: "KFC", jerseyNumber: 9, positionId: 4 },
});
check("third request refused (decision final)", r.status === 409, j(r.body));

r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P2.token,
  body: { name: "Shirdi United", shortName: "SHU", jerseyNumber: 10, positionId: 3 },
});
const shu = r.body.data.id;
r = await call("PATCH", `/teams/${shu}/review`, { token: O, body: { decision: "approve" } });
check(
  "approve request in free tournament -> CONFIRMED",
  r.status === 200 && r.body.data.status === 4,
  j(r.body),
);

// --- Organizer adds team with guest captain ---
const guestCaptainEmail = `guestcap${run}@maidaan.test`;
r = await call("POST", `/tournaments/${FREE}/teams`, {
  token: O,
  body: {
    name: "Shirdi United",
    shortName: "SU2",
    captain: { fullName: "Guest Captain", email: guestCaptainEmail },
    captainJerseyNumber: 1,
    captainPositionId: 1,
  },
});
check("duplicate team name rejected", r.status === 400 && r.body.errors[0].field === "name");
r = await call("POST", `/tournaments/${FREE}/teams`, {
  token: O,
  body: {
    name: "Nashik City",
    shortName: "NC",
    captain: { fullName: "Guest Captain", email: guestCaptainEmail },
    captainJerseyNumber: 1,
    captainPositionId: 1,
  },
});
check(
  "organizer adds team with guest captain -> confirmed",
  r.status === 201 && r.body.data.status === 4 && r.body.data.captain.isVerified === false,
  j(r.body),
);
const nc = r.body.data.id;
await sleep(200);
check("guest captain got account-setup link", Boolean(inviteTokenFor(guestCaptainEmail)));
r = await call("POST", `/tournaments/${FREE}/team-requests`, {
  token: P3.token,
  body: { name: "Rahata Rangers", shortName: "RR", jerseyNumber: 4, positionId: 2 },
});
check("request still accepted when full (waiting list)", r.status === 201);
const rr = r.body.data.id;
r = await call("PATCH", `/teams/${rr}/review`, { token: O, body: { decision: "approve" } });
check("approve beyond maxTeams blocked", r.status === 409, j(r.body));
r = await call("POST", `/tournaments/${FREE}/teams`, {
  token: O,
  body: {
    name: "Extra",
    shortName: "EX",
    captain: { userId: P8.id },
    captainJerseyNumber: 1,
    captainPositionId: 4,
  },
});
check("adding beyond maxTeams blocked", r.status === 409);

// --- Squad ---
r = await call("POST", `/teams/${shu}/members`, {
  token: P4.token,
  body: { player: { userId: P5.id }, positionId: 1, jerseyNumber: 1 },
});
check("non-captain can't invite", r.status === 403);
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { userId: P4.id }, positionId: 3, jerseyNumber: 7 },
});
check(
  "captain invites verified player",
  r.status === 201 && r.body.data.status === 1 && r.body.data.jerseyNumber === 7,
  j(r.body),
);
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { userId: P5.id }, positionId: 1, jerseyNumber: 7 },
});
check("duplicate jersey rejected", r.status === 400 && r.body.errors[0].field === "jerseyNumber");
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { userId: P5.id }, positionId: 4, jerseyNumber: 5 },
});
check(
  "position must be in player's profile",
  r.status === 400 && r.body.errors[0].field === "positionId",
);
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: {
    player: { fullName: "Guest Captain", email: guestCaptainEmail },
    positionId: 4,
    jerseyNumber: 11,
  },
});
check(
  "player already in another team rejected",
  r.status === 400 && r.body.errors[0].field === "player",
  j(r.body),
);
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { fullName: "Verified Dup", email: P6.email }, positionId: 2, jerseyNumber: 12 },
});
check("verified email as guest -> use verified player", r.status === 409);
const guestEmail = `guestplayer${run}@maidaan.test`;
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: {
    player: { fullName: "Guest Player", email: guestEmail },
    positionId: 4,
    jerseyNumber: 11,
  },
});
check(
  "captain invites guest (any position)",
  r.status === 201 && r.body.data.player.isVerified === false,
);
const guestMember = r.body.data.id;
await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { userId: P1.id }, positionId: 4, jerseyNumber: 9 },
});

r = await call("GET", "/me/invitations", { token: P4.token });
check(
  "player sees invitation with context",
  r.status === 200 &&
    r.body.data[0]?.context?.teamName === "Shirdi United" &&
    r.body.data[0].context.jerseyNumber === 7,
  j(r.body),
);
r = await call("POST", `/me/invitations/${r.body.data[0].id}/response`, {
  token: P4.token,
  body: { accept: true },
});
check("player accepts in app", r.status === 200);
await sleep(200);
const guestToken = inviteTokenFor(guestEmail);
r = await call("GET", `/invites/${guestToken}`);
check(
  "guest invite details (needs account setup)",
  r.status === 200 &&
    r.body.data.needsAccountSetup &&
    r.body.data.context.teamName === "Shirdi United",
  j(r.body),
);
r = await call("POST", `/invites/${guestToken}/acceptance`, { body: {} });
check(
  "guest must set password + phone + accept terms",
  r.status === 400 && r.body.errors.length === 3,
);
r = await call("POST", `/invites/${guestToken}/acceptance`, {
  body: { acceptTerms: true, password: "Guest1234", phone: nextPhone() },
});
check(
  "guest accepts: account verified + logged in",
  r.status === 200 && r.body.data.user.accountStatus === 3 && r.body.data.accessToken,
  j(r.body),
);
const guestMe = r.body.data?.user ?? { positions: [] };
check(
  "guest got the chosen position on profile",
  guestMe.positions.some((p) => p.id === 4),
);
const p1Token = inviteTokenFor(P1.email);
r = await call("POST", `/invites/${p1Token}/acceptance`, { body: {} });
check("verified player must log in to accept via link", r.status === 401);
r = await call("POST", `/invites/${p1Token}/decline`);
check("decline via link", r.status === 200);

r = await call("GET", `/teams/${shu}`, { token: P2.token });
check(
  "captain sees squad incl. statuses",
  r.status === 200 && r.body.data.viewerRole === "captain" && r.body.data.members.length === 3,
  j(r.body),
);
const p4Member = r.body.data.members.find((m) => m.player.id === P4.id).id;
r = await call("PATCH", `/teams/${shu}/members/${p4Member}`, {
  token: P2.token,
  body: { jerseyNumber: 10 },
});
check("jersey taken by captain rejected", r.status === 400);
r = await call("PATCH", `/teams/${shu}/members/${p4Member}`, {
  token: P2.token,
  body: { jerseyNumber: 8 },
});
check("captain edits jersey", r.status === 200);
const captainMember = (
  await call("GET", `/teams/${shu}`, { token: P2.token })
).body.data.members.find((m) => m.isCaptain).id;
r = await call("DELETE", `/teams/${shu}/members/${captainMember}`, { token: P2.token });
check("captain can't remove self", r.status === 400);
r = await call("DELETE", `/teams/${shu}/members/${guestMember}`, { token: P2.token });
check("captain removes a player", r.status === 200);

r = await call("PATCH", `/teams/${shu}/lock`, { token: O, body: { isLocked: true } });
check(
  "lock blocked by min squad size",
  r.status === 400 && r.body.errors[0].message.includes("at least 5"),
  j(r.body),
);
for (const [p, pos, jersey] of [
  [P5, 1, 1],
  [P6, 2, 2],
  [P7, 3, 3],
]) {
  await call("POST", `/teams/${shu}/members`, {
    token: P2.token,
    body: { player: { userId: p.id }, positionId: pos, jerseyNumber: jersey },
  });
}
r = await call("PATCH", `/teams/${shu}/lock`, { token: O, body: { isLocked: true } });
check(
  "lock blocked by pending invites",
  r.status === 400 && r.body.errors.some((e) => e.message.includes("pending")),
  j(r.body),
);
for (const p of [P5, P6, P7]) {
  const inv = (await call("GET", "/me/invitations", { token: p.token })).body.data[0];
  await call("POST", `/me/invitations/${inv.id}/response`, {
    token: p.token,
    body: { accept: true },
  });
}
r = await call("PATCH", `/teams/${shu}/lock`, { token: O, body: { isLocked: true } });
check(
  "lock succeeds with 5 active players",
  r.status === 200 && r.body.data.isSquadLocked && r.body.data.squadCount === 5,
  j(r.body),
);
r = await call("POST", `/teams/${shu}/members`, {
  token: P2.token,
  body: { player: { userId: P3.id }, positionId: 2, jerseyNumber: 20 },
});
check("no squad changes after lock", r.status === 409);
r = await call("PATCH", `/teams/${shu}`, { token: P2.token, body: { name: "Renamed" } });
check("no rename after lock", r.status === 409);
r = await call("PATCH", `/teams/${shu}/lock`, { token: O, body: { isLocked: false } });
check("organizer unlocks", r.status === 200 && !r.body.data.isSquadLocked);

// --- Public views ---
r = await call("GET", `/teams/${shu}`);
check(
  "public team page: active players only",
  r.status === 200 &&
    r.body.data.viewerRole === "public" &&
    r.body.data.members.every((m) => m.status === 2) &&
    r.body.data.members.length === 5,
);
check("public member has no contact data", !JSON.stringify(r.body.data.members).includes("@"));
r = await call("GET", `/teams/${rr}`);
check("pending team hidden from public", r.status === 404);
r = await call("GET", `/tournaments/${FREE}/teams`);
check(
  "public list shows confirmed teams with squad counts",
  r.body.data.length === 2 && r.body.data.find((t) => t.id === shu).squadCount === 5,
  j(r.body),
);
r = await call("GET", "/me/teams", { token: P4.token });
check(
  "my teams",
  r.status === 200 &&
    r.body.data[0].team.name === "Shirdi United" &&
    r.body.data[0].jerseyNumber === 8,
);
const playerSearch = await findAcrossPages(
  `/players?search=${encodeURIComponent("Pankaj Four")}`,
  P4.id,
  { token: P2.token },
);
r = playerSearch.res;
const found = playerSearch.hit;
check(
  "player search returns verified players, no contact info",
  r.status === 200 &&
    found &&
    !JSON.stringify(r.body.data).includes("@") &&
    found.positions.length === 2,
  j(r.body),
);

// --- Paid tournament ---
r = await call("POST", `/tournaments/${PAID}/teams`, {
  token: O,
  body: {
    name: "Paid XI",
    shortName: "PXI",
    captain: { userId: P3.id },
    captainJerseyNumber: 4,
    captainPositionId: 2,
  },
});
check(
  "paid tournament team awaits payment",
  r.status === 201 && r.body.data.status === 3,
  j(r.body),
);
const pxi = r.body.data.id;
r = await call("POST", `/teams/${pxi}/members`, {
  token: P3.token,
  body: { player: { userId: P8.id }, positionId: 4, jerseyNumber: 5 },
});
check("no invites before confirmation", r.status === 409);
r = await call("PATCH", `/teams/${pxi}/confirmation`, { token: O, body: { amount: 500, mode: 1 } });
check("organizer confirms paid team manually", r.status === 200 && r.body.data.status === 4);
r = await call("POST", `/tournaments/${PAID}/team-requests`, {
  token: P8.token,
  body: { name: "Eight Stars", shortName: "8S", jerseyNumber: 8, positionId: 4 },
});
const es = r.body.data.id;
r = await call("POST", `/teams/${es}/withdrawal`, { token: P8.token });
check("captain withdraws pending request", r.status === 200);
r = await call("POST", `/tournaments/${PAID}/team-requests`, {
  token: P8.token,
  body: { name: "Eight Stars", shortName: "8S", jerseyNumber: 8, positionId: 4 },
});
check(
  "can request again after withdrawing (2nd of 2)",
  r.status === 201 && r.body.data.requestNumber === 2,
);
r = await call("PATCH", `/teams/${r.body.data.id}/review`, {
  token: O,
  body: { decision: "approve" },
});
check("approve in paid tournament -> awaiting payment", r.body.data.status === 3);
r = await call("POST", `/teams/${r.body.data.id}/withdrawal`, { token: P8.token });
check("captain withdraws awaiting-payment team", r.status === 200);
r = await call("DELETE", `/teams/${pxi}`, { token: O });
check("organizer removes team before start", r.status === 200);
r = await call("POST", `/tournaments/${PAID}/team-requests`, {
  token: P3.token,
  body: { name: "Paid XI again", shortName: "PX2", jerseyNumber: 4, positionId: 2 },
});
check("removed team's captain is free again", r.status === 201, j(r.body));

// --- Staff ---
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: P2.token,
  body: { staffRole: 1, person: { userId: P6.id } },
});
check("only managers invite staff", r.status === 403);
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: O,
  body: { staffRole: 1, person: { userId: P6.id } },
});
check(
  "invite scorer (player in same tournament allowed)",
  r.status === 201 && r.body.data.status === 1,
);
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: O,
  body: { staffRole: 1, person: { userId: P6.id } },
});
check("same person twice in role rejected", r.status === 409);
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: O,
  body: { staffRole: 1, person: { userId: P1.id } },
});
const p1Staff = r.body.data.id;
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: O,
  body: { staffRole: 1, person: { userId: P8.id } },
});
check("max 2 scorers (pending count)", r.status === 409);
r = await call("POST", `/tournaments/${FREE}/staff`, {
  token: O,
  body: { staffRole: 2, person: { fullName: "Media Guest", email: `media${run}@maidaan.test` } },
});
check("invite guest media operator", r.status === 201);
const inv6 = (await call("GET", "/me/invitations", { token: P6.token })).body.data.find(
  (i) => i.type === 3,
);
check("staff invitation visible with role", inv6?.context?.roleLabel === "Scorer", j(inv6));
await call("POST", `/me/invitations/${inv6.id}/response`, {
  token: P6.token,
  body: { accept: true },
});
r = await call("DELETE", `/tournaments/${FREE}/staff/${p1Staff}`, { token: O });
check("organizer removes staff", r.status === 200);
r = await call("GET", "/me/invitations", { token: P1.token });
check("removed staff invite disappears", !r.body.data.some((i) => i.type === 3));
r = await call("GET", `/tournaments/${FREE}/staff`, { token: O });
check(
  "staff list",
  r.status === 200 &&
    r.body.data.length === 2 &&
    r.body.data.find((s) => s.person.id === P6.id).status === 2,
  j(r.body),
);

const failed = results.filter((x) => x[0] === "FAIL");
results.forEach((x) => console.log(x[0], x[1], x[2] ? "=> " + x[2] : ""));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
