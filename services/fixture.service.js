// Groups, fixture generation for every format, and public fixture reads
const { sequelize } = require("../models");
const auditService = require("./audit.service");
const { AUDIT_ACTION, AUDIT_ENTITY } = require("../constants/audit.constants");
const matchRepository = require("../repositories/match.repository");
const teamRepository = require("../repositories/team.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const {
  canManageTournament,
  findManageableTournament,
  findViewableTournament,
} = require("./tournamentAccess.service");
const {
  GROUP_FORMATS,
  assertGroupFormat,
  assertNoStartedMatches,
  assertOpenTournament,
  fieldError,
  findEligibleTeams,
  presentGroup,
  presentMatch,
  presentTeamRef,
  resolveEligibleTeams,
} = require("./fixtureCommon.service");
const { scheduleMatches } = require("./matchSchedule.service");
const cache = require("./cache.service");
const { TOURNAMENT_EVENT, tournamentEvent } = require("./matchNotification.service");
const ApiError = require("../utils/ApiError");
const { CACHE_TTL } = require("../constants/cache.constants");
const fx = require("../utils/fixtures");
const { TOURNAMENT_FORMAT } = require("../constants/tournament.constants");
const {
  MATCH_SLOT,
  MATCH_STAGE,
  MATCH_STATUS,
  knockoutRoundName,
} = require("../constants/match.constants");

const getGroups = async (viewer, tournamentId) => {
  const tournament = await findViewableTournament(viewer, tournamentId);
  const groups = await matchRepository.findGroups(tournament.id);
  const result = {
    groupsCount: tournament.groupsCount,
    qualifiersPerGroup: tournament.qualifiersPerGroup,
    groups: groups.map(presentGroup),
  };
  if (!canManageTournament(viewer, tournament)) return result;
  const placed = new Set(groups.flatMap((group) => group.groupTeams.map((gt) => gt.teamId)));
  const eligible = await findEligibleTeams(tournament.id);
  return {
    ...result,
    eligibleTeams: eligible.map(presentTeamRef),
    unassignedTeams: eligible.filter((team) => !placed.has(team.id)).map(presentTeamRef),
  };
};

const validateGroupSetup = (tournament, groupSizes, qualifiersPerGroup) => {
  if (groupSizes.some((size) => size < 2))
    throw fieldError("groups", "Every group needs at least 2 teams");
  if (tournament.tournamentFormat === TOURNAMENT_FORMAT.GROUP_KNOCKOUT) {
    if (!qualifiersPerGroup)
      throw fieldError("qualifiersPerGroup", "Set how many teams qualify from each group");
    if (qualifiersPerGroup > Math.min(...groupSizes))
      throw fieldError("qualifiersPerGroup", "Qualifiers can't exceed the smallest group size");
    if (qualifiersPerGroup * groupSizes.length < 2)
      throw fieldError("qualifiersPerGroup", "At least 2 teams must reach the knockout stage");
  }
};

const saveGroups = async (tournament, groups, qualifiersPerGroup) => {
  await sequelize.transaction(async (transaction) => {
    if (await matchRepository.countMatches(tournament.id, { transaction })) {
      throw ApiError.conflict("Delete the existing fixtures before changing groups");
    }
    await matchRepository.replaceGroups(tournament.id, groups, { transaction });
    await tournamentRepository.updateTournament(
      tournament,
      {
        groupsCount: groups.length,
        qualifiersPerGroup:
          tournament.tournamentFormat === TOURNAMENT_FORMAT.GROUP_KNOCKOUT
            ? qualifiersPerGroup
            : null,
      },
      { transaction },
    );
  });
};

const drawGroups = async (actor, tournamentId, { groupsCount, qualifiersPerGroup }) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  assertOpenTournament(tournament);
  assertGroupFormat(tournament);
  const eligible = await findEligibleTeams(tournament.id);
  if (eligible.length < groupsCount * 2)
    throw fieldError(
      "groupsCount",
      `${eligible.length} teams are ready (confirmed + locked); ${groupsCount} groups need at least ${groupsCount * 2}`,
    );
  const drawn = fx.drawGroups(
    eligible.map((team) => team.id),
    groupsCount,
  );
  validateGroupSetup(
    tournament,
    drawn.map((group) => group.length),
    qualifiersPerGroup,
  );
  await saveGroups(
    tournament,
    drawn.map((teamIds, index) => ({ name: fx.groupName(index), teamIds })),
    qualifiersPerGroup,
  );
  return getGroups(actor, tournamentId);
};

const setGroups = async (actor, tournamentId, { qualifiersPerGroup, groups }) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  assertOpenTournament(tournament);
  assertGroupFormat(tournament);
  const eligible = await findEligibleTeams(tournament.id);
  const allUuids = groups.flatMap((group) => group.teamIds);
  if (new Set(allUuids).size !== allUuids.length)
    throw fieldError("groups", "A team can be in only one group");
  const resolved = groups.map((group) => ({
    name: group.name,
    teamIds: resolveEligibleTeams(group.teamIds, eligible, "groups").map((team) => team.id),
  }));
  validateGroupSetup(
    tournament,
    resolved.map((group) => group.teamIds.length),
    qualifiersPerGroup,
  );
  await saveGroups(tournament, resolved, qualifiersPerGroup);
  return getGroups(actor, tournamentId);
};

// ---------- generation ----------

const slotFields = (side, entry) => ({
  [`${side}TeamId`]: entry?.teamId ?? null,
  [`${side}Placeholder`]: entry?.placeholder ?? null,
  [`${side}Seed`]: entry?.seed ?? null,
});

// Sequential match numbers within the generation transaction
const createMatchFactory = (tournament, actor, transaction) => {
  let number = 0;
  return (data) => {
    number += 1;
    return matchRepository.createMatch(
      {
        tournamentId: tournament.id,
        status: MATCH_STATUS.SCHEDULED,
        matchNumber: number,
        createdBy: actor.id,
        ...data,
      },
      { transaction },
    );
  };
};

const createRoundRobin = async (create, teamIds, { legs, stage, groupId = null }) => {
  const rounds = fx.roundRobin(teamIds, { legs });
  return rounds.map((pairs, index) => ({
    roundNumber: index + 1,
    build: () =>
      Promise.all(
        pairs.map(([home, away]) =>
          create({
            stage,
            groupId,
            roundNumber: index + 1,
            roundName: `Round ${index + 1}`,
            homeTeamId: home,
            awayTeamId: away,
          }),
        ),
      ),
  }));
};

// Round-major order so match numbers follow play order across groups
const createGroupStages = async (create, groupDefs, legs) => {
  const perGroup = await Promise.all(
    groupDefs.map((group) =>
      createRoundRobin(create, group.teamIds, { legs, stage: group.stage, groupId: group.id }),
    ),
  );
  const maxRounds = Math.max(...perGroup.map((rounds) => rounds.length));
  for (let round = 0; round < maxRounds; round += 1) {
    for (const rounds of perGroup) {
      if (!rounds[round]) continue;
      // Sequential inside a round keeps numbering stable
      await rounds[round].build();
    }
  }
  return maxRounds;
};

/**
 * Creates bracket matches from first-round pairs ({ home, away } entries or null for a bye).
 * Byes move the team (or seed placeholder) straight into the next round. Winners are linked
 * through nextMatchId/nextMatchSlot; an optional third-place match takes the semi-final losers.
 */
const createBracket = async (create, firstRound, { startRound, thirdPlace }, transaction) => {
  let teamsInRound = firstRound.length * 2;
  let previous = [];
  for (const pair of firstRound) {
    if (pair.home && pair.away) {
      const match = await create({
        stage: MATCH_STAGE.KNOCKOUT,
        roundNumber: startRound,
        roundName: knockoutRoundName(teamsInRound),
        ...slotFields("home", pair.home),
        ...slotFields("away", pair.away),
      });
      previous.push({ match });
    } else {
      previous.push({ bye: pair.home ?? pair.away });
    }
  }

  let roundNumber = startRound;
  while (previous.length > 1) {
    teamsInRound /= 2;
    roundNumber += 1;
    const isFinal = teamsInRound === 2;
    if (isFinal && thirdPlace && previous.every((entry) => entry.match)) {
      const [semiA, semiB] = previous.map((entry) => entry.match);
      await create({
        stage: MATCH_STAGE.KNOCKOUT,
        roundNumber,
        roundName: "Third place",
        isThirdPlace: true,
        homePlaceholder: `Loser of M${semiA.matchNumber}`,
        awayPlaceholder: `Loser of M${semiB.matchNumber}`,
      });
    }
    const current = [];
    for (let i = 0; i < previous.length; i += 2) {
      const sideEntry = (entry) =>
        entry.bye ?? { placeholder: `Winner of M${entry.match.matchNumber}` };
      const match = await create({
        stage: MATCH_STAGE.KNOCKOUT,
        roundNumber,
        roundName: knockoutRoundName(teamsInRound),
        ...slotFields("home", sideEntry(previous[i])),
        ...slotFields("away", sideEntry(previous[i + 1])),
      });
      for (const [offset, slot] of [
        [0, MATCH_SLOT.HOME],
        [1, MATCH_SLOT.AWAY],
      ]) {
        const feeder = previous[i + offset].match;
        if (feeder) {
          await feeder.update({ nextMatchId: match.id, nextMatchSlot: slot }, { transaction });
        }
      }
      current.push({ match });
    }
    previous = current;
  }
};

const knockoutFirstRound = (entries) => fx.buildBracket(entries)[0];

const assertEnoughTeams = (teams) => {
  if (teams.length < 2)
    throw ApiError.badRequest(
      "At least 2 teams must be confirmed with a locked squad before generating fixtures",
    );
};

// Groups must cover every eligible team
const loadGroupDefs = async (tournament, eligible, stage) => {
  const groups = await matchRepository.findGroups(tournament.id);
  if (!groups.length) throw ApiError.badRequest("Set up the groups first (draw or place teams)");
  const eligibleIds = new Set(eligible.map((team) => team.id));
  const placed = groups.flatMap((group) => group.groupTeams.map((gt) => gt.teamId));
  const missing = eligible.filter((team) => !placed.includes(team.id));
  if (missing.length)
    throw ApiError.badRequest(
      `Place these teams in a group first: ${missing.map((team) => team.name).join(", ")}`,
    );
  const ineligible = placed.filter((id) => !eligibleIds.has(id));
  if (ineligible.length)
    throw ApiError.badRequest(
      "Some grouped teams are no longer confirmed with a locked squad. Update the groups first.",
    );
  return groups.map((group) => ({
    id: group.id,
    stage,
    teamIds: group.groupTeams.map((gt) => gt.teamId),
  }));
};

const generateFixtures = async (actor, tournamentId, { legs, thirdPlace, replace, schedule }) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  assertOpenTournament(tournament);
  const eligible = await findEligibleTeams(tournament.id);
  assertEnoughTeams(eligible);
  const format = tournament.tournamentFormat;
  const groupDefs = GROUP_FORMATS.includes(format)
    ? await loadGroupDefs(tournament, eligible, MATCH_STAGE.GROUP)
    : null;

  await sequelize.transaction(async (transaction) => {
    await assertNoStartedMatches(tournament, { transaction });
    if (await matchRepository.countMatches(tournament.id, { transaction })) {
      if (!replace)
        throw ApiError.conflict("Fixtures already exist. Confirm to replace them.", [
          { field: "replace", message: "Send replace: true to regenerate" },
        ]);
      await matchRepository.deleteMatches(tournament.id, { transaction });
    }
    const create = createMatchFactory(tournament, actor, transaction);
    const teamIds = fx.shuffle(eligible.map((team) => team.id));

    if (format === TOURNAMENT_FORMAT.LEAGUE) {
      await createGroupStages(create, [{ id: null, stage: MATCH_STAGE.LEAGUE, teamIds }], legs);
    } else if (format === TOURNAMENT_FORMAT.KNOCKOUT) {
      const firstRound = knockoutFirstRound(teamIds.map((teamId) => ({ teamId })));
      await createBracket(create, firstRound, { startRound: 1, thirdPlace }, transaction);
    } else if (format === TOURNAMENT_FORMAT.GROUP_LEAGUE) {
      await createGroupStages(create, groupDefs, legs);
    } else if (format === TOURNAMENT_FORMAT.GROUP_KNOCKOUT) {
      const groupRounds = await createGroupStages(create, groupDefs, legs);
      const seeds = fx.crossoverEntries(groupDefs.length, tournament.qualifiersPerGroup);
      const toEntry = (seed) => ({ seed, placeholder: fx.seedPlaceholder(seed) });
      const total = groupDefs.length * tournament.qualifiersPerGroup;
      const usePairs = seeds.pairs && fx.nextPowerOfTwo(total) === total;
      const firstRound = usePairs
        ? seeds.pairs.map(([home, away]) => ({ home: toEntry(home), away: toEntry(away) }))
        : knockoutFirstRound((seeds.entries ?? seeds.pairs.flat()).map(toEntry));
      await createBracket(
        create,
        firstRound,
        { startRound: groupRounds + 1, thirdPlace },
        transaction,
      );
    }
    await auditService.recordAction(
      {
        actor,
        action: AUDIT_ACTION.FIXTURES_GENERATED,
        entityType: AUDIT_ENTITY.TOURNAMENT,
        entityUuid: tournament.uuid,
        tournamentId: tournament.id,
        summary: `${replace ? "Regenerated" : "Generated"} fixtures for ${tournament.name}`,
        details: { teams: eligible.length, legs: legs ?? null, thirdPlace: thirdPlace ?? null },
      },
      { transaction },
    );
  });

  // One "fixtures are out" notification, so scheduling here stays silent
  if (schedule) await scheduleMatches(actor, tournamentId, schedule, { silent: true });
  await tournamentEvent(TOURNAMENT_EVENT.FIXTURES_PUBLISHED, tournament.id, actor.id);
  return listMatches(actor, tournamentId, {});
};

const deleteFixtures = async (actor, tournamentId) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  await sequelize.transaction(async (transaction) => {
    await assertNoStartedMatches(tournament, { transaction });
    await matchRepository.deleteMatches(tournament.id, { transaction });
    await auditService.recordAction(
      {
        actor,
        action: AUDIT_ACTION.FIXTURES_DELETED,
        entityType: AUDIT_ENTITY.TOURNAMENT,
        entityUuid: tournament.uuid,
        tournamentId: tournament.id,
        summary: `Deleted all fixtures of ${tournament.name}`,
      },
      { transaction },
    );
  });
  return null;
};

// ---------- scheduling ----------

// Match lists are cached per tournament and filter set (cleared on any change)
const listMatches = async (viewer, tournamentId, filters) => {
  const tournament = await findViewableTournament(viewer, tournamentId);
  return cache.rememberForTournament(
    tournament.id,
    `matches:${JSON.stringify(filters ?? {})}`,
    CACHE_TTL.TOURNAMENT_READS,
    () => findMatchList(tournament, filters ?? {}),
  );
};

const findMatchList = async (tournament, filters) => {
  const resolved = { ...filters };
  if (filters.teamId) {
    const team = await teamRepository.findTeamByUuid(filters.teamId);
    if (!team || team.tournamentId !== tournament.id) return [];
    resolved.teamId = team.id;
  }
  if (filters.groupId) {
    const groups = await matchRepository.findGroups(tournament.id);
    const group = groups.find((item) => item.uuid === filters.groupId);
    if (!group) return [];
    resolved.groupId = group.id;
  }
  if (filters.date) {
    resolved.from = fx.zonedDateTime(filters.date, "00:00");
    resolved.to = new Date(resolved.from.getTime() + 24 * 60 * 60000);
  }
  const matches = await matchRepository.findMatches(tournament.id, resolved);
  return matches.map(presentMatch);
};

// Knockout rounds in order, for the bracket view
const getBracket = async (viewer, tournamentId) => {
  const tournament = await findViewableTournament(viewer, tournamentId);
  return cache.rememberForTournament(tournament.id, "bracket", CACHE_TTL.TOURNAMENT_READS, () =>
    buildBracket(tournament),
  );
};

const buildBracket = async (tournament) => {
  const matches = await matchRepository.findMatches(tournament.id, {
    stage: MATCH_STAGE.KNOCKOUT,
  });
  const rounds = new Map();
  matches.forEach((match) => {
    const key = match.isThirdPlace ? "third" : match.roundNumber;
    if (!rounds.has(key))
      rounds.set(key, { roundNumber: match.roundNumber, name: match.roundName, matches: [] });
    rounds.get(key).matches.push(presentMatch(match));
  });
  const ordered = [...rounds.entries()].filter(([key]) => key !== "third").map(([, r]) => r);
  return { rounds: ordered, thirdPlace: rounds.get("third")?.matches[0] ?? null };
};

module.exports = {
  getGroups,
  drawGroups,
  setGroups,
  generateFixtures,
  deleteFixtures,
  listMatches,
  getBracket,
};
