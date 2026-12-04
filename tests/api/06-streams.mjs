// Phase 6 streams API end-to-end checks (run from the backend folder)
import fs from "node:fs";
import { createRequire } from "node:module";
import { signIn } from "./lib/signIn.mjs";
const backend = createRequire(new URL("../../package.json", import.meta.url));
const { Team, TournamentStaff, User, sequelize } = backend("./models");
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
  await sleep(250);
  const otp = [
    ...strip(fs.readFileSync(LOG, "utf8")).matchAll(
      new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g"),
    ),
  ].at(-1)[1];
  await call("POST", "/auth/email-verification", {
    token: r.body.data.accessToken,
    body: { otp, phone: `7${run}${String(Math.floor(Math.random() * 900) + 100)}`.slice(0, 10) },
  });
  return {
    email,
    token: await login(email, "Pass1234"),
    user: await User.findOne({ where: { email } }),
  };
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
const media = await makePlayer("Manoj Media");
const scorer = await makePlayer("Suraj Scorer");
const outsider = await makePlayer("Om Outsider");

const makeTournament = async (label, streaming) => {
  const t = (
    await call("POST", "/tournaments", {
      token: A,
      body: {
        name: `${label} ${run}`,
        organizerId: orgId,
        cityPlaceId: cityId,
        isStreamingEnabled: streaming,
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
      startDate: "2027-06-10",
      endDate: "2027-06-12",
      registrationDeadline: "2027-06-05",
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
  await TournamentStaff.create({
    tournamentId: dbId,
    userId: media.user.id,
    staffRole: 2,
    status: 2,
    joinedAt: new Date(),
  });
  await TournamentStaff.create({
    tournamentId: dbId,
    userId: scorer.user.id,
    staffRole: 1,
    status: 2,
    joinedAt: new Date(),
  });
  for (let i = 0; i < 3; i += 1)
    await Team.create({
      tournamentId: dbId,
      name: `${label.split(" ")[0]} ${i + 1}`,
      shortName: `S${i + 1}`,
      captainUserId: media.user.id,
      status: 4,
      source: 1,
      isSquadLocked: true,
      confirmedAt: new Date(),
    });
  const matches = (
    await call("POST", `/tournaments/${t.slug}/fixtures`, {
      token: O,
      body: {
        schedule: {
          startDate: "2027-06-10",
          firstKickoff: "09:00",
          lastKickoff: "17:00",
          slotMinutes: 60,
        },
      },
    })
  ).body.data;
  return { slug: t.slug, matches };
};
const T = await makeTournament("Stream Cup", true);
const D = await makeTournament("Quiet Cup", false);
const [m1, m2] = T.matches;

let r = await call("GET", `/tournaments/${D.slug}/streams`);
check(
  "streaming off → empty, isEnabled false",
  r.status === 200 && r.body.data.isEnabled === false && r.body.data.streams.length === 0,
  j(r.body),
);
r = await call("POST", `/tournaments/${D.slug}/streams`, {
  token: O,
  body: { url: "https://youtu.be/abcdEFGhij1" },
});
check("can't add streams when streaming is off", r.status === 400, j(r.body));

r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: { url: "https://vimeo.com/123" },
});
check("non-YouTube link rejected", r.status === 400 && r.body.errors[0].field === "url", j(r.body));
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: {
    url: "https://www.youtube.com/watch?v=abcdEFGhij1&t=5s",
    scheduledAt: "2027-06-10T08:30:00+05:30",
  },
});
const opening = r.body.data?.stream;
check(
  "organizer adds a tournament stream (title from YouTube)",
  r.status === 201 &&
    opening.title === "Mock video abcdEFGhij1" &&
    opening.videoId === "abcdEFGhij1" &&
    opening.isEmbeddable === true &&
    opening.channelName === "Maidaan Baller" &&
    opening.status === 1 &&
    opening.match === null &&
    r.body.data.warnings.length === 0,
  j(r.body),
);
check(
  "embed uses youtube-nocookie",
  opening.embedUrl === "https://www.youtube-nocookie.com/embed/abcdEFGhij1" &&
    opening.watchUrl.endsWith("v=abcdEFGhij1"),
);
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: media.token,
  body: { url: "youtu.be/abcdEFGhij2", matchId: m1.id },
});
const matchStream = r.body.data?.stream;
check(
  "media operator adds a match stream (title = match, time = kick-off)",
  r.status === 201 &&
    matchStream.title.startsWith(`M${m1.matchNumber} · `) &&
    matchStream.scheduledAt === m1.scheduledAt &&
    matchStream.match.id === m1.id,
  j(r.body),
);
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: { url: "https://youtu.be/abcdEFGhij3", matchId: m1.id },
});
check("one stream per match", r.status === 409 && r.body.errors[0].field === "matchId", j(r.body));
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: { url: "https://youtu.be/abcdEFGhij3", matchId: D.matches[0].id },
});
check("match from another tournament rejected", r.status === 400, j(r.body));
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: scorer.token,
  body: { url: "https://youtu.be/abcdEFGhij3" },
});
check("scorers can't manage streams", r.status === 403, j(r.body));
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: outsider.token,
  body: { url: "https://youtu.be/abcdEFGhij3" },
});
check("outsiders can't manage streams", r.status === 403);
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  body: { url: "https://youtu.be/abcdEFGhij3" },
});
check("login required", r.status === 401);
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: { url: "https://www.youtube.com/live/NoEmbed0001", title: "Award ceremony" },
});
const ceremony = r.body.data?.stream;
check(
  "embedding disabled → saved with a warning",
  r.status === 201 &&
    ceremony.isEmbeddable === false &&
    /Watch on YouTube/.test(r.body.data.warnings[0]) &&
    ceremony.title === "Award ceremony",
  j(r.body),
);
r = await call("POST", `/tournaments/${T.slug}/streams`, {
  token: O,
  body: { url: "https://youtu.be/Private0001", title: "Day 2 highlights" },
});
const privateStream = r.body.data?.stream;
check(
  "private/not-yet-public → saved with a warning",
  r.status === 201 &&
    privateStream.isEmbeddable === null &&
    /private/.test(r.body.data.warnings[0]) &&
    privateStream.thumbnailUrl.includes("Private0001"),
  j(r.body),
);

// Status changes
r = await call("PATCH", `/streams/${matchStream.id}`, { token: media.token, body: { status: 2 } });
check(
  "go live records the start",
  r.status === 200 && r.body.data.stream.status === 2 && r.body.data.stream.startedAt,
  j(r.body),
);
r = await call("GET", `/tournaments/${T.slug}/streams`, { token: media.token });
check(
  "list: live first, canManage for media operator",
  r.body.data.streams[0].id === matchStream.id &&
    r.body.data.canManage === true &&
    r.body.data.streams.length === 4,
  j(r.body.data.streams.map((s) => [s.title, s.status])),
);
r = await call("GET", `/tournaments/${T.slug}/streams`);
check(
  "public list without manage rights",
  r.body.data.canManage === false && r.body.data.isEnabled === true,
);
r = await call("PATCH", `/streams/${matchStream.id}`, { token: O, body: { status: 3 } });
check(
  "end records the end",
  r.body.data.stream.status === 3 && r.body.data.stream.endedAt && r.body.data.stream.startedAt,
);
r = await call("PATCH", `/streams/${matchStream.id}`, { token: O, body: { status: 1 } });
check(
  "back to scheduled clears the end",
  r.body.data.stream.status === 1 && r.body.data.stream.endedAt === null,
);
r = await call("PATCH", `/streams/${opening.id}`, {
  token: O,
  body: { url: "https://youtu.be/abcdEFGhij9", title: "Opening ceremony" },
});
check(
  "changing the link re-checks YouTube",
  r.status === 200 &&
    r.body.data.stream.videoId === "abcdEFGhij9" &&
    r.body.data.stream.title === "Opening ceremony",
  j(r.body),
);
r = await call("PATCH", `/streams/${opening.id}`, { token: O, body: { matchId: m1.id } });
check("can't move a stream onto a match that has one", r.status === 409, j(r.body));
r = await call("PATCH", `/streams/${opening.id}`, { token: O, body: { matchId: m2.id } });
check(
  "attach a tournament stream to a free match",
  r.status === 200 && r.body.data.stream.match.id === m2.id,
  j(r.body),
);
r = await call("PATCH", `/streams/${opening.id}`, { token: scorer.token, body: { status: 2 } });
check("scorer can't change stream status", r.status === 403);

// Match page and single stream
r = await call("GET", `/matches/${m1.id}`);
check(
  "match detail includes its stream",
  r.body.data.stream?.id === matchStream.id && r.body.data.stream.embedUrl,
  j(r.body.data.stream),
);
r = await call("GET", `/matches/${D.matches[0].id}`);
check("no stream on a tournament without streaming", r.body.data.stream === null);
r = await call("GET", `/streams/${ceremony.id}`);
check("public single stream", r.status === 200 && r.body.data.title === "Award ceremony");
r = await call("GET", "/me/streaming", { token: media.token });
check(
  "/me/streaming lists only streaming-enabled tournaments",
  r.status === 200 &&
    r.body.data.some((t) => t.slug === T.slug) &&
    !r.body.data.some((t) => t.slug === D.slug),
  j(r.body),
);
r = await call("DELETE", `/streams/${matchStream.id}`, { token: media.token });
check("media operator removes a stream", r.status === 200);
r = await call("GET", `/matches/${m1.id}`);
check("match no longer shows it", r.body.data.stream === null);

// Admin turns streaming off
r = await call("PATCH", `/tournaments/${T.slug}`, {
  token: A,
  body: { isStreamingEnabled: false },
});
check(
  "admin disables streaming",
  r.status === 200 && r.body.data.isStreamingEnabled === false,
  j(r.body),
);
r = await call("GET", `/tournaments/${T.slug}/streams`);
check(
  "streams hidden while disabled",
  r.body.data.isEnabled === false && r.body.data.streams.length === 0,
);
r = await call("PATCH", `/streams/${ceremony.id}`, { token: O, body: { status: 2 } });
check("no changes while disabled", r.status === 400, j(r.body));
r = await call("PATCH", `/tournaments/${T.slug}`, { token: O, body: { isStreamingEnabled: true } });
check("organizer can't switch streaming on", r.status === 403 || r.status === 400, j(r.body));

const fails = results.filter((x) => x[0] === "FAIL");
results.forEach(([s, n, d]) => console.log(`${s} ${n}${d ? "  → " + d : ""}`));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
await sequelize.close();
process.exit(fails.length ? 1 : 0);
