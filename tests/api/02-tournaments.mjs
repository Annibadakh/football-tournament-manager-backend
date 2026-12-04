// Phase 2 tournaments API end-to-end checks (MySQL + S3 emulator + dev sample places)
import { signIn } from "./lib/signIn.mjs";
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const results = [];
const check = (name, cond, detail = "") =>
  results.push([cond ? "PASS" : "FAIL", name, cond ? "" : detail]);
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
const login = async (email, password) => (await signIn(email, password)).body.data;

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

const j = (x) => JSON.stringify(x).slice(0, 400);

const admin = await login("owner@maidaan.test", "Owner1234");
const organizer = await login("organizer@maidaan.test", "Organizer1");
check("logins", admin?.accessToken && organizer?.accessToken);
const A = admin.accessToken,
  O = organizer.accessToken;

// Categories & places
let r = await call("GET", "/tournament-categories");
check(
  "categories public",
  r.status === 200 &&
    r.body.data.gameFormats.length === 6 &&
    r.body.data.ageGroups.length === 8 &&
    r.body.data.genderCategories.length === 3,
);
const sevenASide = r.body.data.gameFormats.find((g) => g.code === "7_A_SIDE");
const openAge = r.body.data.ageGroups.find((g) => g.code === "OPEN");
const men = r.body.data.genderCategories.find((g) => g.code === "MEN");
r = await call("GET", "/places/autocomplete?query=ko&type=city");
check("places need login", r.status === 401);
r = await call("GET", "/places/autocomplete?query=kop&type=city", { token: A });
check(
  "city autocomplete (sample)",
  r.status === 200 && r.body.data[0].googlePlaceId === "sample-kopargaon",
  j(r.body),
);
r = await call("GET", "/places/autocomplete?query=sanjivani&type=city", { token: A });
check("city filter excludes venues", r.status === 200 && r.body.data.length === 0);
r = await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-kopargaon" } });
check(
  "resolve city place",
  r.status === 200 && r.body.data.id && r.body.data.latitude === 19.8833,
  j(r.body),
);
const cityId = r.body.data.id;
r = await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-kopargaon" } });
check("resolve is idempotent (same uuid)", r.body.data.id === cityId);
r = await call("POST", "/places", { token: A, body: { googlePlaceId: "nope" } });
check("unknown place 404", r.status === 404);
const venueId = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-sanjivani-ground" } })
).body.data.id;
const shirdiTurf = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-shirdi-turf" } })
).body.data.id;

// Create
const me = (await call("GET", "/me", { token: O })).body.data;
r = await call("POST", "/tournaments", {
  token: O,
  body: { name: "Nope", organizerId: me.id, cityPlaceId: cityId },
});
check("organizer cannot create", r.status === 403);
r = await call("POST", "/tournaments", {
  token: A,
  body: {
    name: "Sanjivani Unity Cup 2026",
    organizerId: (await call("GET", "/me", { token: A })).body.data.id,
    cityPlaceId: cityId,
  },
});
check(
  "organizer must have organizer role",
  r.status === 400 && r.body.errors[0].field === "organizerId",
);
r = await call("POST", "/tournaments", {
  token: A,
  body: {
    name: "Sanjivani Unity Cup 2026",
    organizerId: me.id,
    cityPlaceId: cityId,
    isStreamingEnabled: true,
  },
});
check(
  "admin creates draft tournament",
  r.status === 201 &&
    r.body.data.status === 1 &&
    r.body.data.slug.startsWith("sanjivani-unity-cup-2026-") &&
    r.body.data.city.name === "Kopargaon" &&
    r.body.data.isStreamingEnabled,
  j(r.body),
);
const T = r.body.data.slug,
  tUuid = r.body.data.id;

r = await call("GET", `/tournaments/${T}/rules`, { token: O });
check(
  "master rules copied to new tournament",
  r.status === 200 && r.body.data.length === 9 && !r.body.data[0].isCustom,
  j(r.body),
);
const masterRules = r.body.data;

// Draft visibility
r = await call("GET", `/tournaments/${T}`);
check("draft hidden from public (404)", r.status === 404);
r = await call("GET", `/tournaments/${tUuid}`, { token: O });
check("organizer sees own draft (by uuid)", r.status === 200);
r = await call("GET", "/me/tournaments?pageSize=50", { token: O });
check(
  "/me/tournaments lists own draft",
  r.status === 200 && r.body.data.some((t) => t.id === tUuid),
);
r = await call("GET", `/tournaments?search=${encodeURIComponent("Unity Cup")}`);
check("public list excludes drafts", r.status === 200 && !r.body.data.some((t) => t.id === tUuid));

// Organizer edits
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { isStreamingEnabled: false } });
check("organizer can't change admin-only fields", r.status === 403);
r = await call("PATCH", `/tournaments/${T}/status`, { token: O, body: { status: 2 } });
check(
  "open registration blocked until details complete",
  r.status === 400 && r.body.errors.length >= 10,
  j(r.body),
);
r = await call("PATCH", `/tournaments/${T}`, {
  token: O,
  body: { startDate: "2026-12-20", endDate: "2026-12-10" },
});
check("end before start rejected", r.status === 400 && r.body.errors[0].field === "endDate");
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { gameFormatId: 99 } });
check("unknown category rejected", r.status === 400 && r.body.errors[0].field === "gameFormatId");
r = await call("PATCH", `/tournaments/${T}`, {
  token: O,
  body: {
    description: "Annual inter-village football tournament.",
    tournamentFormat: 4,
    gameFormatId: sevenASide.id,
    ageGroupId: openAge.id,
    genderCategoryId: men.id,
    startDate: "2026-12-20",
    endDate: "2026-12-27",
    registrationDeadline: "2026-12-15",
    entryFee: 1500,
    minTeams: 4,
    maxTeams: 16,
    minSquadSize: 7,
    maxSquadSize: 12,
    venuePlaceId: venueId,
    venueDetails: "Behind the college",
    contactPhone: "9876543210",
  },
});
check(
  "organizer completes details",
  r.status === 200 &&
    r.body.data.venue.name === "Sanjivani Grass Ground" &&
    r.body.data.entryFee === 1500 &&
    r.body.data.gameFormat.playersPerSide === 7,
  j(r.body),
);
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { pointsWin: 1, pointsDraw: 2 } });
check("points must be win>=draw>=loss", r.status === 400);
r = await call("PATCH", `/tournaments/${T}/status`, { token: O, body: { status: 4 } });
check("invalid transition DRAFT->COMPLETED", r.status === 400);
r = await call("PATCH", `/tournaments/${T}/status`, { token: O, body: { status: 2 } });
check(
  "open registration",
  r.status === 200 && r.body.data.status === 2 && r.body.data.publishedAt,
  j(r.body),
);

// Public list, search, near me, filters
r = await call("GET", `/tournaments/${T}`);
check(
  "public can open tournament page by slug",
  r.status === 200 && r.body.data.organizer.fullName,
);
check(
  "search by venue name",
  Boolean((await findAcrossPages("/tournaments?search=sanjivani%20grass", tUuid)).hit),
);
check(
  "search by city",
  Boolean((await findAcrossPages("/tournaments?search=kopargaon", tUuid)).hit),
);
check(
  "search by district",
  Boolean((await findAcrossPages("/tournaments?search=ahilyanagar", tUuid)).hit),
);
const near = await findAcrossPages(
  "/tournaments?latitude=19.7669&longitude=74.4775&radiusKm=25",
  tUuid,
);
const hit = near.hit;
check(
  "near me (Shirdi, 25 km) finds it with distance",
  near.res.status === 200 && hit && hit.distanceKm > 10 && hit.distanceKm < 20,
  j(near.res.body).slice(0, 200),
);
check(
  "near me (5 km) excludes it",
  !(await findAcrossPages("/tournaments?latitude=19.7669&longitude=74.4775&radiusKm=5", tUuid)).hit,
);
r = await call("GET", `/tournaments?gameFormatId=${sevenASide.id}&status=2`);
check(
  "filter by game format + status",
  r.body.data.some((t) => t.id === tUuid),
);
r = await call("GET", "/tournaments?gameFormatId=1");
check("other game format excludes it", !r.body.data.some((t) => t.id === tUuid));
r = await call("GET", "/tournaments?status=1");
check("status=draft filter rejected on public list", r.status === 400);
r = await call("GET", "/tournaments?latitude=19.7");
check("latitude without longitude rejected", r.status === 400);

// Grounds
r = await call("PUT", `/tournaments/${T}/grounds`, {
  token: O,
  body: {
    grounds: [
      { name: "Ground A", placeId: venueId },
      { name: "Turf 2", placeId: shirdiTurf },
    ],
  },
});
check(
  "grounds saved",
  r.status === 200 && r.body.data.length === 2 && r.body.data[1].place.name === "Sai Turf Arena",
  j(r.body),
);
const [g1, g2] = r.body.data;
r = await call("PUT", `/tournaments/${T}/grounds`, {
  token: O,
  body: {
    grounds: [
      { id: g2.id, name: "Ground A" },
      { id: g1.id, name: "Turf 2", placeId: venueId },
    ],
  },
});
check(
  "swap names keeps ground ids",
  r.status === 200 && r.body.data[0].id === g2.id && r.body.data[0].name === "Ground A",
  j(r.body),
);
r = await call("PUT", `/tournaments/${T}/grounds`, {
  token: O,
  body: { grounds: [{ name: "X" }, { name: "x" }] },
});
check("duplicate ground names rejected", r.status === 400);
r = await call("GET", `/tournaments/${T}/grounds`);
check("public grounds list", r.status === 200 && r.body.data.length === 2);

// Rules
r = await call("PUT", `/tournaments/${T}/rules`, {
  token: O,
  body: {
    rules: [
      { masterRuleId: masterRules[0].masterRuleId },
      { title: "Match duration", description: "Two halves of 20 minutes with a 5 minute break." },
      { masterRuleId: masterRules[5].masterRuleId },
    ],
  },
});
check(
  "tournament rule book: 2 master + 1 custom, ordered",
  r.status === 200 &&
    r.body.data.length === 3 &&
    r.body.data[1].isCustom &&
    r.body.data[1].title === "Match duration",
  j(r.body),
);

// Master rule book admin
r = await call("POST", "/rules", { token: O, body: { title: "x", description: "y", category: 1 } });
check("organizer can't edit master rules", r.status === 403);
r = await call("POST", "/rules", {
  token: A,
  body: { title: "Shin guards", description: "All players must wear shin guards.", category: 4 },
});
check("admin adds master rule", r.status === 201);
const newRule = r.body.data.id;
r = await call("PATCH", `/rules/${newRule}`, { token: A, body: { isActive: false } });
check("admin deactivates rule", r.status === 200 && r.body.data.isActive === false);
r = await call("GET", "/rules");
check(
  "public rules exclude inactive",
  r.status === 200 && !r.body.data.some((x) => x.id === newRule),
);
r = await call("GET", "/rules?includeInactive=true", { token: A });
check(
  "admin can include inactive",
  r.body.data.some((x) => x.id === newRule),
);
r = await call("PUT", `/tournaments/${T}/rules`, {
  token: O,
  body: { rules: [{ masterRuleId: newRule }] },
});
check("inactive master rule can't be selected", r.status === 400);

// Logo upload to S3
const member = await login("aniket1795676802641@maidaan.test", "Another123").catch(() => null);
if (member?.accessToken) {
  r = await call("POST", "/uploads", {
    token: member.accessToken,
    body: { purpose: 2, contentType: "image/webp", size: 1000, entityId: T },
  });
  check("member can't upload for someone's tournament", r.status === 403);
}
r = await call("POST", "/uploads", {
  token: O,
  body: { purpose: 2, contentType: "image/webp", size: 1000 },
});
check("tournament upload needs entityId", r.status === 400);
r = await call("POST", "/uploads", {
  token: O,
  body: { purpose: 2, contentType: "image/webp", size: 1000, entityId: T },
});
check(
  "logo presigned POST",
  r.status === 201 && r.body.data.key.startsWith(`tournaments/${tUuid}/logo/`),
  j(r.body),
);
const up = r.body.data;
const form = new FormData();
Object.entries(up.fields).forEach(([k, v]) => form.append(k, v));
form.append("file", new Blob([new Uint8Array(1000)], { type: "image/webp" }));
check(
  "logo uploaded to S3",
  [201, 204].includes((await fetch(up.url, { method: "POST", body: form })).status),
);
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { logoKey: up.key } });
check(
  "logo saved with signed url",
  r.status === 200 && r.body.data.logoUrl?.includes("X-Amz-Signature"),
);
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { bannerKey: up.key } });
check("logo key can't be used as banner", r.status === 400);

// Lifecycle locks
r = await call("PATCH", `/tournaments/${T}/status`, { token: O, body: { status: 3 } });
check("start tournament (ONGOING)", r.status === 200 && r.body.data.status === 3);
r = await call("PATCH", `/tournaments/${T}`, { token: O, body: { entryFee: 100, maxTeams: 20 } });
check("structure locked after start", r.status === 400 && r.body.errors.length === 2, j(r.body));
r = await call("PATCH", `/tournaments/${T}`, {
  token: O,
  body: { description: "Now live!", endDate: "2026-12-28" },
});
check(
  "description and end date still editable",
  r.status === 200 && r.body.data.endDate === "2026-12-28",
);
r = await call("PATCH", `/tournaments/${T}/status`, { token: O, body: { status: 1 } });
check("can't go back to draft once ongoing", r.status === 400);
r = await call("PATCH", `/tournaments/${T}/status`, { token: A, body: { status: 4 } });
check("admin completes tournament", r.status === 200 && r.body.data.status === 4);

// Player city
r = await call("PATCH", "/me", { token: O, body: { cityPlaceId: cityId } });
check(
  "profile city is a place",
  r.status === 200 &&
    r.body.data.city.name === "Kopargaon" &&
    r.body.data.city.district === "Ahilyanagar",
  j(r.body),
);
r = await call("PATCH", "/me", {
  token: O,
  body: { cityPlaceId: "00000000-0000-4000-8000-000000000000" },
});
check("unknown city place rejected", r.status === 400 && r.body.errors[0].field === "cityPlaceId");

const failed = results.filter((x) => x[0] === "FAIL");
results.forEach((x) => console.log(x[0], x[1], x[2] ? "=> " + x[2] : ""));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
