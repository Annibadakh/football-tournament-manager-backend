// Every tournament in the coverage matrix, with grounds, rule books and staff (and their invites)
const {
  TOURNAMENT_STATUS,
  TOURNAMENT_FORMAT,
  PUBLIC_STATUSES,
} = require("../../../constants/tournament.constants");
const { STAFF_ROLE, STAFF_STATUS } = require("../../../constants/team.constants");
const { INVITE_TYPE } = require("../../../constants/invite.constants");
const { TOURNAMENTS, CUSTOM_RULES } = require("../data/tournaments");
const { createInviteMaker } = require("../lib/invites");

const slugify = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const DESCRIPTIONS = [
  "Floodlit turf, referees for every match and medals for the top three teams.",
  "A community tournament for local clubs and office teams. Bring your best squad!",
  "Fast games, friendly crowd and prize money for the winners and runners-up.",
  null,
];
const VENUE_DETAILS = [
  "Entry from the main gate. Parking for two-wheelers inside, cars on the service road.",
  "Changing rooms and drinking water available. Reach 20 minutes before kick-off.",
  null,
];

// Pool players for staff roles: prefer people from the tournament's region
const createStaffPicker = (ctx) => {
  const taken = new Set();
  return (poolKey, region) => {
    const pool = poolKey === "guest" ? ctx.users.guests : ctx.users.pools[poolKey];
    const local = pool.filter((p) => p.region === region && !taken.has(p.user.id));
    const candidates = local.length ? local : pool.filter((p) => !taken.has(p.user.id));
    const chosen = ctx.random.pick(candidates);
    taken.add(chosen.user.id);
    return chosen.user;
  };
};

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { Tournament, TournamentGround, TournamentRule, TournamentStaff, Rule } = models;
  const { GameFormat, AgeGroup, GenderCategory } = models;
  const { personas } = ctx.users;
  const { cities, venues } = ctx.places;
  const makeInvite = createInviteMaker(ctx);
  const pickStaff = createStaffPicker(ctx);

  const idsByCode = async (Model) =>
    Object.fromEntries(
      (await Model.findAll({ attributes: ["id", "code"] })).map((r) => [r.code, r.id]),
    );
  const gameFormats = await GameFormat.findAll();
  const gameIds = Object.fromEntries(gameFormats.map((g) => [g.code, g.id]));
  const ageIds = await idsByCode(AgeGroup);
  const genderIds = await idsByCode(GenderCategory);
  const masterRules = await Rule.findAll({
    where: { isActive: true },
    order: [["sortOrder", "ASC"]],
  });

  const tournaments = {};
  const counts = { grounds: 0, rules: 0, staff: 0 };
  let slugCounter = 0;

  for (const def of TOURNAMENTS) {
    const city = cities[def.city];
    const venue = def.venue && venues[def.city].find((v) => v.area === def.venue);
    const organizer = personas[def.organizer].user;
    const status = TOURNAMENT_STATUS[def.status];
    const { dates = {} } = def;
    slugCounter += 1;

    const values = {
      name: def.name,
      slug: `${slugify(def.name)}-d${String(slugCounter).padStart(4, "0")}`,
      organizerId: organizer.id,
      cityPlaceId: city.place.id,
      status,
      isStreamingEnabled: Boolean(def.streaming),
      createdBy: personas[def.createdBy].user.id,
      updatedBy: organizer.id,
      createdAt: time.daysAgo(Math.max(-(dates.published ?? -2) + 5, 3)),
    };
    if (!def.basicOnly) {
      Object.assign(values, {
        description: random.pick(DESCRIPTIONS),
        venuePlaceId: venue?.id ?? null,
        venueDetails: random.pick(VENUE_DETAILS),
        contactPhone: organizer.phone,
        tournamentFormat: TOURNAMENT_FORMAT[def.format],
        gameFormatId: gameIds[def.game],
        ageGroupId: ageIds[def.age],
        genderCategoryId: genderIds[def.gender],
        startDate: dates.start !== undefined ? time.day(dates.start) : null,
        endDate: dates.end !== undefined ? time.day(dates.end) : null,
        registrationDeadline: dates.deadline !== undefined ? time.day(dates.deadline) : null,
        entryFee: def.fee ?? null,
        minTeams: def.teams?.[0] ?? null,
        maxTeams: def.teams?.[1] ?? null,
        minSquadSize: def.squad?.[0] ?? null,
        maxSquadSize: def.squad?.[1] ?? null,
        halfMinutes: def.halfMinutes ?? null,
        extraTimeHalfMinutes: def.extraTimeHalfMinutes ?? null,
        yellowCardNoticeThreshold: def.yellowThreshold ?? 2,
      });
      if (def.points) {
        [values.pointsWin, values.pointsDraw, values.pointsLoss] = def.points;
      }
    }
    if (PUBLIC_STATUSES.includes(status))
      values.publishedAt = time.daysAgo(-(dates.published ?? -1));
    const tournament = await Tournament.create(values);

    // Grounds: named pitches at the venue (or other grounds in the same city)
    const grounds = [];
    for (let i = 0; i < (def.grounds ?? 0); i += 1) {
      const cityVenues = venues[def.city];
      const place = i === 0 && venue ? venue : cityVenues[i % cityVenues.length];
      grounds.push(
        await TournamentGround.create({
          tournamentId: tournament.id,
          name: def.grounds > 1 ? `Turf ${String.fromCharCode(65 + i)}` : "Main ground",
          placeId: place.id,
          sortOrder: i + 1,
        }),
      );
    }
    counts.grounds += grounds.length;

    // Rule book: the master rules as a new tournament gets them, some with custom rules added
    // and one master rule dropped
    const ruleRows = masterRules
      .filter((rule, index) => !(def.customRules && index === masterRules.length - 1))
      .map((rule) => ({ ruleId: rule.id }));
    if (def.customRules) CUSTOM_RULES.forEach((rule) => ruleRows.push({ ...rule }));
    await TournamentRule.bulkCreate(
      ruleRows.map((row, index) => ({ ...row, tournamentId: tournament.id, sortOrder: index + 1 })),
    );
    counts.rules += ruleRows.length;

    // Staff, each with the invite that brought them in
    const staff = [];
    for (const [who, role, staffStatus] of def.staff ?? []) {
      const user = who.startsWith("pool:")
        ? pickStaff(who.slice(5), city.region)
        : who === "guest"
          ? pickStaff("guest", city.region)
          : personas[who].user;
      const row = await TournamentStaff.create({
        tournamentId: tournament.id,
        userId: user.id,
        staffRole: STAFF_ROLE[role],
        status: STAFF_STATUS[staffStatus],
        activeLock: ["INVITED", "ACTIVE"].includes(staffStatus) ? 1 : null,
        invitedBy: organizer.id,
      });
      const inviteStatus = {
        INVITED: "PENDING",
        ACTIVE: "ACCEPTED",
        REMOVED: "ACCEPTED",
        DECLINED: "DECLINED",
      }[staffStatus];
      const { answeredAt } = await makeInvite({
        type: INVITE_TYPE.STAFF_ASSIGN,
        user,
        inviter: organizer,
        status: inviteStatus,
        payload: { staffId: row.id },
        sentDaysAgo: staffStatus === "INVITED" ? 1 : Math.max(-(dates.published ?? -3), 2),
        label: `${role === "SCORER" ? "Scorer" : "Media operator"} invite — ${def.name}`,
      });
      if (inviteStatus === "ACCEPTED") await row.update({ joinedAt: answeredAt });
      staff.push({ row, user, role, status: staffStatus });
    }
    counts.staff += staff.length;

    tournaments[def.key] = { def, tournament, grounds, staff, organizer, city };
  }

  ctx.tournaments = tournaments;
  const byStatus = {};
  Object.values(tournaments).forEach(({ def }) => {
    byStatus[def.status] = (byStatus[def.status] ?? 0) + 1;
  });
  return {
    tournaments: `${TOURNAMENTS.length} (${Object.entries(byStatus)
      .map(([s, n]) => `${s.toLowerCase()} ${n}`)
      .join(", ")})`,
    grounds: counts.grounds,
    "rule book entries": counts.rules,
    "staff assignments": counts.staff,
    "pending invite links": ctx.inviteLinks.length,
  };
};

module.exports = {
  name: "tournaments",
  description: "every status/format/category, grounds, rule books, staff",
  run,
};
