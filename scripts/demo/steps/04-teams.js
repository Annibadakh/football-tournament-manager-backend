// Teams in every status, squads (locked/unlocked, min/max/below minimum), members in every status,
// and the invites behind them (team join + account setup)
const { TEAM_STATUS, TEAM_SOURCE, MEMBER_STATUS } = require("../../../constants/team.constants");
const { TOURNAMENT_STATUS } = require("../../../constants/tournament.constants");
const { INVITE_TYPE } = require("../../../constants/invite.constants");
const { ACCOUNT_STATUS } = require("../../../constants/user.constants");
const { TEAM_PLANS, eligiblePools, AREAS, SUFFIXES, SUFFIXES_BY_AGE } = require("../data/teams");
const { createInviteMaker } = require("../lib/invites");

const RELEASED = ["REJECTED", "WITHDRAWN", "REMOVED"];
const PLAYED = [
  TOURNAMENT_STATUS.ONGOING,
  TOURNAMENT_STATUS.COMPLETED,
  TOURNAMENT_STATUS.CANCELLED,
];

// { count, status, captains: {i: key}, players: {i: [keys]} } → explicit team list
const expandPlan = (plan) => {
  if (plan.teams) return plan.teams;
  return Array.from({ length: plan.count }, (_, index) => ({
    status: plan.status,
    locked: plan.locked,
    // About a third of teams came in through a captain's request
    source: index % 3 === 2 ? "REQUEST" : "ORGANIZER",
    captain: plan.captains?.[index],
    players: plan.players?.[index],
    extra: plan.removedPerTeam ? { removed: plan.removedPerTeam } : undefined,
  }));
};

const parsePoolRef = (ref) => {
  const match = ref.match(/^(\w+)(?:(<=|>=)(\d+))?$/);
  return { pool: match[1], op: match[2], age: Number(match[3]) };
};

const shortNameOf = (name, taken) => {
  const words = name
    .replace(/[^A-Za-z ]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  const initials = words
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  const candidates = [
    initials.slice(0, 4),
    (words[0].slice(0, 2) + (words[1]?.[0] ?? "")).toUpperCase(),
    (words[0].slice(0, 3) + (words[1]?.[0] ?? "")).toUpperCase(),
  ].filter((c) => c.length >= 2);
  for (const candidate of candidates) if (!taken.has(candidate)) return candidate;
  for (let n = 1; ; n += 1) {
    const candidate = `${initials.slice(0, 3)}${n}`.slice(0, 4);
    if (!taken.has(candidate)) return candidate;
  }
};

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { Team, TeamMember } = models;
  const { personas, pools, guests, positionIds } = ctx.users;
  const makeInvite = createInviteMaker(ctx);
  const counts = { teams: 0, members: 0, byStatus: {}, memberStatus: {} };
  const usedGuests = new Set();
  ctx.teams = {};

  const pickGuest = (region) => {
    const free = guests.filter((g) => !usedGuests.has(g.user.id));
    const local = free.filter((g) => g.region === region);
    const guest = random.pick(local.length ? local : free);
    usedGuests.add(guest.user.id);
    return guest;
  };

  for (const [tournamentKey, plan] of Object.entries(TEAM_PLANS)) {
    const { def, tournament, organizer, city } = ctx.tournaments[tournamentKey];
    const used = new Set();
    const teamNames = new Set();
    const shortNames = new Set();
    const [minSquad, maxSquad] = def.squad;
    const played = PLAYED.includes(tournament.status);
    const opened = time.daysAgo(-(def.dates.published ?? -3));
    const closes = time.at(Math.min(def.dates.deadline ?? 0, 0), "20:00");

    // Candidate players: eligible pools, people from this region first
    const candidates = random
      .shuffle(
        eligiblePools(def.gender, def.age).flatMap((ref) => {
          const { pool, op, age } = parsePoolRef(ref);
          return pools[pool].filter((p) => !op || (op === "<=" ? p.age <= age : p.age >= age));
        }),
      )
      .filter((p) => p.positions.length)
      .sort((a, b) => (b.region === city.region) - (a.region === city.region));
    const takePlayer = ({ gk = false } = {}) => {
      const free = candidates.filter((p) => !used.has(p.user.id));
      const chosen = (gk && free.find((p) => p.positions[0] === "GK")) || free[0];
      if (!chosen) return null;
      used.add(chosen.user.id);
      return chosen;
    };
    const personaPerson = (key) => {
      used.add(personas[key].user.id);
      return personas[key];
    };

    const teamName = () => {
      const areas = AREAS[def.city] ?? AREAS.pune;
      const suffixes = SUFFIXES_BY_AGE[def.age] ?? SUFFIXES;
      for (;;) {
        const name = `${random.pick(areas)} ${random.pick(suffixes)}`;
        if (!teamNames.has(name)) {
          teamNames.add(name);
          return name;
        }
      }
    };

    const results = [];
    for (const spec of expandPlan(plan)) {
      const status = spec.status;
      const source = spec.source ?? "ORGANIZER";
      const captain =
        spec.captain === "guest"
          ? pickGuest(city.region)
          : spec.captain
            ? personaPerson(spec.captain)
            : takePlayer();
      if (!captain) throw new Error(`No eligible players left for a captain in ${def.name}`);
      const name = teamName();
      const shortName = shortNameOf(name, shortNames);
      shortNames.add(shortName);

      // When things happened: created during registration, decided a day or two later
      const createdAt = new Date(
        opened.getTime() + random.next() * Math.max(closes.getTime() - opened.getTime(), time.DAY),
      );
      const later = (days) => {
        const date = new Date(createdAt.getTime() + days * time.DAY);
        return date > time.runStartedAt ? time.ago(30) : date;
      };
      const isRequest = source === "REQUEST";
      const confirmed = status === "CONFIRMED";
      const team = await Team.create({
        tournamentId: tournament.id,
        name,
        shortName,
        captainUserId: captain.user.id,
        status: TEAM_STATUS[status],
        source: TEAM_SOURCE[source],
        requestNumber: isRequest ? (spec.requestNumber ?? 1) : null,
        isSquadLocked: Boolean(spec.locked),
        lockedAt: spec.locked ? later(3) : null,
        lockedBy: spec.locked ? organizer.id : null,
        confirmedAt: confirmed ? later(1) : null,
        confirmedBy: confirmed ? organizer.id : null,
        reviewedAt: isRequest && status !== "PENDING_APPROVAL" ? later(1) : null,
        reviewedBy: isRequest && status !== "PENDING_APPROVAL" ? organizer.id : null,
        rejectionReason: spec.rejectionReason ?? null,
        createdBy: isRequest ? captain.user.id : organizer.id,
        updatedBy: organizer.id,
        createdAt,
      });

      // ---------- squad ----------
      const extra = spec.extra ?? {};
      const pendingCount =
        (extra.invited ?? 0) +
        (extra.invitedGuests ?? 0) +
        (extra.expired ?? 0) +
        (spec.invited?.length ?? 0);
      const targetSize =
        {
          captain: 1,
          min: minSquad,
          max: maxSquad,
          below: Math.max(2, minSquad - 3),
        }[spec.size] ??
        (typeof spec.size === "number"
          ? spec.size
          : random.int(minSquad, Math.min(maxSquad, minSquad + 3)));
      const activeTarget = Math.max(1, targetSize - pendingCount);

      const jerseys = random.shuffle(Array.from({ length: 99 }, (_, i) => i + 1));
      const takeJersey = (preferred) => {
        const index = preferred && jerseys.includes(preferred) ? jerseys.indexOf(preferred) : 0;
        return jerseys.splice(index, 1)[0];
      };
      const members = [];
      const addMember = (person, memberStatus, { isCaptain = false } = {}) => {
        const code = random.pick(person.positions);
        members.push({
          person,
          status: memberStatus,
          isCaptain,
          positionCode: code,
          jerseyNumber: takeJersey(code === "GK" ? 1 : isCaptain ? 10 : null),
          joinedAt: ["ACTIVE", "REMOVED"].includes(memberStatus)
            ? later(isCaptain ? 0 : random.next() * 3)
            : null,
        });
      };

      addMember(captain, "ACTIVE", { isCaptain: true });
      (spec.players ?? []).forEach((key) => addMember(personaPerson(key), "ACTIVE"));
      while (members.length < activeTarget) {
        const hasKeeper = members.some((m) => m.positionCode === "GK");
        const person = takePlayer({ gk: !hasKeeper });
        if (!person) {
          console.warn(`  ! ran out of players for ${def.name} / ${name}`);
          break;
        }
        addMember(person, "ACTIVE");
      }
      (spec.invited ?? []).forEach((key) => addMember(personaPerson(key), "INVITED"));
      for (let i = 0; i < (extra.invited ?? 0); i += 1) {
        const person = takePlayer();
        if (person) addMember(person, "INVITED");
      }
      for (let i = 0; i < (extra.invitedGuests ?? 0); i += 1)
        addMember(pickGuest(city.region), "INVITED");
      for (const [key, memberStatus] of [
        ["expired", "INVITED"],
        ["declined", "DECLINED"],
        ["cancelled", "CANCELLED"],
        ["removed", "REMOVED"],
      ]) {
        for (let i = 0; i < (extra[key] ?? 0); i += 1) {
          const person = takePlayer();
          if (!person) continue;
          addMember(person, memberStatus);
          if (key === "expired") members[members.length - 1].expiredInvite = true;
        }
      }

      // A rejected, withdrawn or removed team releases its squad
      if (RELEASED.includes(status)) {
        members.forEach((m) => {
          if (m.status === "ACTIVE") m.status = "REMOVED";
          else if (m.status === "INVITED") m.status = "CANCELLED";
        });
      }

      const rows = await TeamMember.bulkCreate(
        members.map((m) => ({
          teamId: team.id,
          tournamentId: tournament.id,
          userId: m.person.user.id,
          positionId: positionIds[m.positionCode],
          jerseyNumber: m.jerseyNumber,
          isCaptain: m.isCaptain,
          status: MEMBER_STATUS[m.status],
          activeLock: ["INVITED", "ACTIVE"].includes(m.status) ? 1 : null,
          invitedBy: m.isCaptain ? null : captain.user.id,
          joinedAt: m.joinedAt,
          createdAt: m.isCaptain ? createdAt : later(random.next() * 2),
        })),
      );

      // ---------- invites behind each membership ----------
      for (const [index, m] of members.entries()) {
        const member = rows[index];
        m.member = member;
        if (m.isCaptain) {
          // A guest captain is asked to set up their account; an old tournament's guest never did
          if (m.person.user.accountStatus === ACCOUNT_STATUS.GUEST) {
            await makeInvite({
              type: INVITE_TYPE.ACCOUNT_SETUP,
              user: m.person.user,
              inviter: organizer,
              status: played ? "EXPIRED" : "PENDING",
              sentDaysAgo: played ? 30 : 1,
              label: `Guest captain sets up their account — ${name}`,
            });
          }
          continue;
        }
        const wasInvitedDaysAgo = Math.max(
          1,
          Math.round((time.runStartedAt - createdAt) / time.DAY) - 1,
        );
        const inviteStatus = m.expiredInvite
          ? "EXPIRED"
          : {
              ACTIVE: "ACCEPTED",
              REMOVED: "ACCEPTED",
              INVITED: "PENDING",
              DECLINED: "DECLINED",
              CANCELLED: "REVOKED",
            }[m.status];
        await makeInvite({
          type: INVITE_TYPE.TEAM_JOIN,
          user: m.person.user,
          inviter: captain.user,
          status: inviteStatus,
          payload: { teamMemberId: member.id },
          sentDaysAgo: m.expiredInvite ? 9 : inviteStatus === "PENDING" ? 1 : wasInvitedDaysAgo,
          label: `Squad invite — ${name} (${def.name})`,
        });
      }

      counts.teams += 1;
      counts.members += members.length;
      counts.byStatus[status] = (counts.byStatus[status] ?? 0) + 1;
      members.forEach((m) => {
        counts.memberStatus[m.status] = (counts.memberStatus[m.status] ?? 0) + 1;
      });
      results.push({ team, spec, captain, members });
    }
    ctx.teams[tournamentKey] = results;
  }

  // ---------- account-setup invites with no team behind them ----------
  // Admins and organizers were created by an admin and set up their accounts from the email
  for (const key of Object.keys(personas)) {
    const { user, role } = personas[key];
    if (!["ADMIN", "ORGANIZER"].includes(role)) continue;
    await makeInvite({
      type: INVITE_TYPE.ACCOUNT_SETUP,
      user,
      inviter: role === "ADMIN" ? personas.owner.user : personas.admin.user,
      status: "ACCEPTED",
      sentDaysAgo: 210,
    });
  }
  // Players who were once guests and claimed their account
  for (const person of random.sample(pools.men, 10)) {
    await makeInvite({
      type: INVITE_TYPE.ACCOUNT_SETUP,
      user: person.user,
      inviter: personas.organizer.user,
      status: "ACCEPTED",
      sentDaysAgo: random.int(40, 300),
    });
  }
  // Guests who never answered: expired links, and one resent (old link revoked, new one pending)
  const quietGuests = guests.filter((g) => !usedGuests.has(g.user.id));
  for (const guest of quietGuests.slice(0, 6)) {
    await makeInvite({
      type: INVITE_TYPE.ACCOUNT_SETUP,
      user: guest.user,
      inviter: personas[guest.addedBy].user,
      status: "EXPIRED",
      sentDaysAgo: random.int(10, 60),
    });
  }
  const resent = quietGuests[6];
  await makeInvite({
    type: INVITE_TYPE.ACCOUNT_SETUP,
    user: resent.user,
    inviter: personas.organizer.user,
    status: "REVOKED",
    sentDaysAgo: 5,
  });
  await makeInvite({
    type: INVITE_TYPE.ACCOUNT_SETUP,
    user: resent.user,
    inviter: personas.organizer.user,
    status: "PENDING",
    sentDaysAgo: 1,
    label: "Guest sets up their account (link was resent)",
  });

  const [inviteCounts] = await ctx.sequelize.query(
    "SELECT type, status, COUNT(*) n FROM invites GROUP BY type, status ORDER BY type, status",
  );
  const label = (obj) =>
    Object.entries(obj)
      .map(([k, v]) => `${k.toLowerCase()} ${v}`)
      .join(", ");
  return {
    teams: `${counts.teams} (${label(counts.byStatus)})`,
    "squad members": `${counts.members} (${label(counts.memberStatus)})`,
    "invites (type/status: count)": inviteCounts
      .map((r) => `${r.type}/${r.status}: ${r.n}`)
      .join(", "),
    "pending invite links": ctx.inviteLinks.length,
  };
};

module.exports = { name: "teams", description: "teams, squads, members and their invites", run };
