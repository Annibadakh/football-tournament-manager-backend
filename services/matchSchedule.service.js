// Auto-scheduling and single-match edits with clash checks
const { sequelize } = require("../models");
const matchRepository = require("../repositories/match.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const { canManageTournament, findManageableTournament } = require("./tournamentAccess.service");
const {
  assertOpenTournament,
  durationOf,
  fieldError,
  findEligibleTeams,
  presentMatch,
  resolveEligibleTeams,
  resolveGround,
} = require("./fixtureCommon.service");
const {
  MATCH_EVENT,
  TOURNAMENT_EVENT,
  matchEvent,
  snapshotMatch,
  tournamentEvent,
} = require("./matchNotification.service");
const ApiError = require("../utils/ApiError");
const fx = require("../utils/fixtures");
const { TOURNAMENT_FORMAT } = require("../constants/tournament.constants");
const { MATCH_STAGE, MATCH_STATUS } = require("../constants/match.constants");

const MATCH_NUMBER_RETRIES = 3;

const scheduleMatches = async (
  actor,
  tournamentId,
  { startDate, firstKickoff, lastKickoff, slotMinutes, groundIds, reschedule = false },
  { silent = false } = {},
) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  assertOpenTournament(tournament);
  if (firstKickoff > lastKickoff)
    throw fieldError("lastKickoff", "The last kick-off must be after the first kick-off");
  const grounds = await tournamentRepository.findGrounds(tournament.id);
  const chosen = groundIds?.length
    ? groundIds.map((uuid) => {
        const ground = grounds.find((item) => item.uuid === uuid);
        if (!ground) throw fieldError("groundIds", "Choose this tournament's grounds");
        return ground;
      })
    : grounds;
  if (!chosen.length) throw fieldError("groundIds", "Add at least one ground first");

  const matches = await matchRepository.findMatches(tournament.id, {
    status: MATCH_STATUS.SCHEDULED,
  });
  const toSchedule = matches.filter((match) => reschedule || !match.scheduledAt);
  const pendingIds = new Set(toSchedule.map((match) => match.id));
  const busy = (
    await matchRepository.findScheduledForClashes(
      tournament.id,
      chosen.map((ground) => ground.id),
    )
  ).filter((match) => !pendingIds.has(match.id));

  const { assignments, unscheduledIds } = fx.autoSchedule(
    toSchedule.map((match) => ({
      id: match.id,
      roundKey: `${match.stage}-${match.roundNumber}`,
      homeTeamId: match.homeTeamId,
      awayTeamId: match.awayTeamId,
    })),
    {
      startDate,
      firstKickoff,
      lastKickoff,
      slotMinutes,
      groundIds: chosen.map((ground) => ground.id),
      busy,
      durationMinutes: durationOf(tournament),
    },
  );

  const byId = new Map(toSchedule.map((match) => [match.id, match]));
  await sequelize.transaction(async (transaction) => {
    for (const assignment of assignments) {
      await matchRepository.updateMatch(
        byId.get(assignment.id),
        { scheduledAt: assignment.scheduledAt, groundId: assignment.groundId },
        { transaction },
      );
    }
  });
  if (assignments.length && !silent)
    await tournamentEvent(TOURNAMENT_EVENT.MATCHES_SCHEDULED, tournament.id, actor.id);
  return { scheduledCount: assignments.length, unscheduledCount: unscheduledIds.length };
};

// ---------- single matches ----------

const findMatchForManager = async (actor, matchUuid, options) => {
  const match = await matchRepository.findMatchByUuid(matchUuid, options);
  if (!match) throw ApiError.notFound("Match not found");
  const tournament = await tournamentRepository.findTournamentById(match.tournamentId);
  if (!canManageTournament(actor, tournament))
    throw ApiError.forbidden("You can't manage this match");
  return { match, tournament };
};

const assertNotStarted = (match) => {
  if (match.status !== MATCH_STATUS.SCHEDULED)
    throw ApiError.conflict("Only matches that haven't started can be changed");
};

// Blocking clashes fail the request; same-day warnings are returned to the caller
const checkClashes = async (tournament, candidate) => {
  const others = await matchRepository.findScheduledForClashes(
    tournament.id,
    candidate.groundId ? [candidate.groundId] : [],
  );
  const { errors, warnings } = fx.findClashes(candidate, others, {
    durationMinutes: durationOf(tournament),
  });
  const numberOf = (id) => others.find((match) => match.id === id)?.matchNumber;
  if (errors.length) {
    throw ApiError.conflict(
      "This time clashes with another match",
      errors.map((error) => ({
        field: error.type === "ground" ? "groundId" : "scheduledAt",
        message:
          error.type === "ground"
            ? `The ground is in use by match M${numberOf(error.matchId)} at that time`
            : `A team is already playing match M${numberOf(error.matchId)} at that time`,
      })),
    );
  }
  return warnings.map((warning) => ({
    type: warning.type,
    message: `A team also plays match M${numberOf(warning.matchId)} on the same day`,
  }));
};

const resolveTeams = async (tournament, { homeTeamId, awayTeamId }) => {
  if (homeTeamId && homeTeamId === awayTeamId)
    throw fieldError("awayTeamId", "Choose two different teams");
  const uuids = [homeTeamId, awayTeamId].filter(Boolean);
  if (!uuids.length) return {};
  const eligible = await findEligibleTeams(tournament.id);
  const [home, away] = [homeTeamId, awayTeamId].map((uuid, index) =>
    uuid
      ? resolveEligibleTeams([uuid], eligible, index ? "awayTeamId" : "homeTeamId")[0]
      : undefined,
  );
  return {
    ...(home && { homeTeamId: home.id, homePlaceholder: null }),
    ...(away && { awayTeamId: away.id, awayPlaceholder: null }),
  };
};

const getMatchResponse = async (matchUuid, warnings = []) => ({
  match: presentMatch(await matchRepository.findMatchByUuid(matchUuid)),
  warnings,
});

const addMatch = async (actor, tournamentId, data) => {
  const tournament = await findManageableTournament(actor, tournamentId);
  assertOpenTournament(tournament);
  if (!data.homeTeamId || !data.awayTeamId) throw fieldError("homeTeamId", "Choose both teams");
  const teams = await resolveTeams(tournament, data);
  const ground = await resolveGround(tournament, data.groundId);
  const groups = data.groupId ? await matchRepository.findGroups(tournament.id) : [];
  const group = data.groupId ? groups.find((item) => item.uuid === data.groupId) : null;
  if (data.groupId && !group) throw fieldError("groupId", "Choose one of this tournament's groups");

  const stage =
    data.stage ??
    (group
      ? MATCH_STAGE.GROUP
      : tournament.tournamentFormat === TOURNAMENT_FORMAT.LEAGUE
        ? MATCH_STAGE.LEAGUE
        : MATCH_STAGE.KNOCKOUT);
  const candidate = {
    id: null,
    groundId: ground?.id ?? null,
    scheduledAt: data.scheduledAt ?? null,
    ...teams,
  };
  const warnings = await checkClashes(tournament, candidate);
  const createWithNextNumber = () =>
    sequelize.transaction(async (transaction) =>
      matchRepository.createMatch(
        {
          tournamentId: tournament.id,
          stage,
          groupId: group?.id ?? null,
          roundNumber: data.roundNumber ?? 1,
          roundName: data.roundName ?? null,
          matchNumber: (await matchRepository.maxMatchNumber(tournament.id, { transaction })) + 1,
          status: MATCH_STATUS.SCHEDULED,
          groundId: candidate.groundId,
          scheduledAt: candidate.scheduledAt,
          createdBy: actor.id,
          ...teams,
        },
        { transaction },
      ),
    );
  // Two organizers adding at once can pick the same number: retry with the next one
  let match;
  for (let attempt = 1; !match; attempt += 1) {
    try {
      match = await createWithNextNumber();
    } catch (error) {
      if (error.name !== "SequelizeUniqueConstraintError" || attempt >= MATCH_NUMBER_RETRIES)
        throw error;
    }
  }
  await matchEvent(MATCH_EVENT.ADDED, match.id, actor.id);
  return getMatchResponse(match.uuid, warnings);
};

const sameTime = (a, b) =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

const updateMatch = async (actor, matchUuid, changes) => {
  const { match, tournament } = await findMatchForManager(actor, matchUuid);
  assertNotStarted(match);
  const teams = await resolveTeams(tournament, changes);
  const merged = {
    homeTeamId: teams.homeTeamId ?? match.homeTeamId,
    awayTeamId: teams.awayTeamId ?? match.awayTeamId,
  };
  if (merged.homeTeamId && merged.homeTeamId === merged.awayTeamId)
    throw fieldError("awayTeamId", "Choose two different teams");
  const ground =
    changes.groundId === undefined ? undefined : await resolveGround(tournament, changes.groundId);
  const update = {
    ...teams,
    ...(ground !== undefined && { groundId: ground?.id ?? null }),
    ...(changes.scheduledAt !== undefined && { scheduledAt: changes.scheduledAt }),
    ...(changes.roundName !== undefined && { roundName: changes.roundName }),
  };
  const warnings = await checkClashes(tournament, {
    id: match.id,
    groundId: update.groundId !== undefined ? update.groundId : match.groundId,
    scheduledAt: update.scheduledAt !== undefined ? update.scheduledAt : match.scheduledAt,
    ...merged,
  });
  const timeChanged =
    update.scheduledAt !== undefined && !sameTime(update.scheduledAt, match.scheduledAt);
  const groundChanged = update.groundId !== undefined && update.groundId !== match.groundId;
  await matchRepository.updateMatch(match, update);
  if (timeChanged || groundChanged) await matchEvent(MATCH_EVENT.RESCHEDULED, match.id, actor.id);
  return getMatchResponse(match.uuid, warnings);
};

const deleteMatch = async (actor, matchUuid) => {
  const { match, tournament } = await findMatchForManager(actor, matchUuid);
  assertNotStarted(match);
  const snapshot = snapshotMatch(match, tournament);
  await matchRepository.deleteMatch(match);
  await matchEvent(MATCH_EVENT.REMOVED, null, actor.id, snapshot);
  return null;
};

// ---------- reads ----------

module.exports = { scheduleMatches, addMatch, updateMatch, deleteMatch };
