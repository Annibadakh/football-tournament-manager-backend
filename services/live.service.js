// Live scoring: clock, events, undo, results, knockout advancement and match reads
const { sequelize } = require("../models");
const liveRepository = require("../repositories/live.repository");
const matchRepository = require("../repositories/match.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const userRepository = require("../repositories/user.repository");
const storageService = require("./storage.service");
const streamService = require("./stream.service");
const { createCardNotices, presentNotice } = require("./cardNotice.service");
const { groupTables } = require("./standings.service");
const { MATCH_EVENT, matchEvent } = require("./matchNotification.service");
const {
  assertViewable,
  canManageTournament,
  canScore,
  isAdmin,
} = require("./tournamentAccess.service");
const { matchSettingsOf, presentMatch } = require("./fixtureCommon.service");
const ApiError = require("../utils/ApiError");
const ml = require("../utils/matchLogic");
const { presentPerson } = require("../utils/person");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { TEAM_STATUS } = require("../constants/team.constants");
const { TOURNAMENT_FORMAT, TOURNAMENT_STATUS } = require("../constants/tournament.constants");
const {
  DECIDED_BY,
  FIXTURE_RULES,
  MATCH_EVENT_TYPE,
  MATCH_LOG_ACTION,
  MATCH_PERIOD,
  MATCH_SLOT,
  MATCH_STAGE,
  MATCH_STATUS,
  PERIOD_TRANSITIONS,
} = require("../constants/match.constants");

const DONE_STATUSES = [
  MATCH_STATUS.COMPLETED,
  MATCH_STATUS.WALKOVER,
  MATCH_STATUS.FORFEIT,
  MATCH_STATUS.CANCELLED,
];

const CONSOLE_LOG_LIMIT = 30;

const fieldError = (field, message) => ApiError.badRequest(message, [{ field, message }]);

// ---------- presenters ----------

const presentEvent = (event) => ({
  id: event.uuid,
  type: event.type,
  team: event.team && {
    id: event.team.uuid,
    name: event.team.name,
    shortName: event.team.shortName,
  },
  player: presentPerson(event.player),
  assist: presentPerson(event.assist),
  minute: event.minute,
  period: event.period,
  isSecondYellow: event.isSecondYellow,
  createdAt: event.createdAt,
});

const loadMatch = async (matchUuid) => {
  const match = await matchRepository.findMatchByUuid(matchUuid);
  if (!match) throw ApiError.notFound("Match not found");
  const tournament = await tournamentRepository.findTournamentById(match.tournamentId);
  return { match, tournament };
};

const loadForScorer = async (actor, matchUuid) => {
  const loaded = await loadMatch(matchUuid);
  if (!(await canScore(actor, loaded.tournament)))
    throw ApiError.forbidden("Only the organizer and the tournament's scorers can score matches");
  return loaded;
};

const loadForManager = async (actor, matchUuid) => {
  const loaded = await loadMatch(matchUuid);
  if (!canManageTournament(actor, loaded.tournament))
    throw ApiError.forbidden("Only the organizer can do this");
  return loaded;
};

const assertLive = (match) => {
  if (match.status !== MATCH_STATUS.LIVE)
    throw ApiError.conflict("Scores can only change while the match is live");
};

// ---------- shared state ----------

const liveState = async (match, tournament) => {
  const events = await liveRepository.findMatchEvents(match.id);
  const settings = matchSettingsOf(tournament);
  return {
    id: match.uuid,
    status: match.status,
    period: match.period,
    periodStartedAt: match.periodStartedAt,
    minute: ml.currentMinute(match.period, match.periodStartedAt, settings),
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    decidedBy: match.decidedBy,
    winnerTeamId: match.winnerTeam?.uuid ?? null,
    version: match.version,
    serverTime: new Date(),
    events: events.map(presentEvent),
  };
};

const refreshed = (matchUuid) => matchRepository.findMatchByUuid(matchUuid);

const bump = (match, changes, { transaction }) =>
  matchRepository.updateMatch(match, changes, { transaction });

const recomputeScore = async (match, { transaction }) => {
  const events = await liveRepository.findMatchEvents(match.id, { transaction });
  const score = ml.scoreFromEvents(events, match.homeTeamId, match.awayTeamId);
  return { homeScore: score.home, awayScore: score.away };
};

// ---------- clock ----------

const changePeriod = async (actor, matchUuid, { period }) => {
  const { match, tournament } = await loadForScorer(actor, matchUuid);
  if (DONE_STATUSES.includes(match.status)) throw ApiError.conflict("This match is already over");
  if (!PERIOD_TRANSITIONS[match.period].includes(period))
    throw fieldError("period", "That step isn't possible from the current period");
  const isStart = match.period === MATCH_PERIOD.NOT_STARTED;
  if (isStart) {
    if (tournament.status !== TOURNAMENT_STATUS.ONGOING)
      throw ApiError.conflict("Start the tournament before starting matches");
    if (!match.homeTeamId || !match.awayTeamId)
      throw ApiError.conflict("Both teams must be known before kick-off");
    if ([match.homeTeam, match.awayTeam].some((team) => team.status !== TEAM_STATUS.CONFIRMED))
      throw ApiError.conflict("Both teams must still be confirmed in the tournament");
  }
  if (period === MATCH_PERIOD.EXTRA_FIRST_HALF && match.stage !== MATCH_STAGE.KNOCKOUT)
    throw fieldError("period", "Extra time is only played in knockout matches");

  const settings = matchSettingsOf(tournament);
  await sequelize.transaction(async (transaction) => {
    const now = new Date();
    await liveRepository.createEvent(
      {
        matchId: match.id,
        tournamentId: match.tournamentId,
        type: MATCH_EVENT_TYPE.PERIOD,
        period,
        minute: ml.periodBaseMinute(period, settings),
        createdBy: actor.id,
      },
      { transaction },
    );
    await bump(
      match,
      {
        period,
        periodStartedAt: now,
        ...(isStart && { status: MATCH_STATUS.LIVE, startedAt: now, homeScore: 0, awayScore: 0 }),
      },
      { transaction },
    );
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.PERIOD,
      { period },
      { transaction },
    );
  });
  return liveState(await refreshed(matchUuid), tournament);
};

// ---------- events ----------

// Active squad members of both teams, keyed by user uuid
const loadSquads = async (match) => {
  const members = await liveRepository.findActiveMembers([match.homeTeamId, match.awayTeamId]);
  return new Map(members.map((member) => [member.user.uuid, member]));
};

const addEvent = async (actor, matchUuid, { type, teamId, playerId, assistId, minute }) => {
  const { match, tournament } = await loadForScorer(actor, matchUuid);
  assertLive(match);
  const side =
    match.homeTeam?.uuid === teamId ? "home" : match.awayTeam?.uuid === teamId ? "away" : null;
  if (!side) throw fieldError("teamId", "Choose one of the two teams");
  const team = match[`${side}Team`];
  const squads = await loadSquads(match);
  const player = squads.get(playerId);
  if (!player || player.teamId !== team.id)
    throw fieldError("playerId", `Choose a player from ${team.name}'s squad`);
  let assist = null;
  if (assistId) {
    if (type !== MATCH_EVENT_TYPE.GOAL) throw fieldError("assistId", "Only goals have an assist");
    assist = squads.get(assistId);
    if (!assist || assist.teamId !== team.id || assistId === playerId)
      throw fieldError("assistId", "Choose a teammate for the assist");
  }

  const settings = matchSettingsOf(tournament);
  const eventMinute = minute ?? ml.currentMinute(match.period, match.periodStartedAt, settings);
  const created = await sequelize.transaction(async (transaction) => {
    const locked = await liveRepository.lockMatch(match.id, { transaction });
    assertLive(locked);
    const base = {
      matchId: match.id,
      tournamentId: match.tournamentId,
      teamId: team.id,
      playerUserId: player.userId,
      minute: eventMinute,
      period: locked.period,
      createdBy: actor.id,
    };
    const isCard = [MATCH_EVENT_TYPE.YELLOW_CARD, MATCH_EVENT_TYPE.RED_CARD].includes(type);
    if (isCard) {
      const reds = await liveRepository.countPlayerEvents(
        match.id,
        player.userId,
        MATCH_EVENT_TYPE.RED_CARD,
        { transaction },
      );
      if (reds) throw fieldError("playerId", "This player has already been sent off");
    }
    const events = [
      await liveRepository.createEvent(
        { ...base, type, assistUserId: assist?.userId ?? null },
        { transaction },
      ),
    ];
    if (type === MATCH_EVENT_TYPE.YELLOW_CARD) {
      const yellows = await liveRepository.countPlayerEvents(
        match.id,
        player.userId,
        MATCH_EVENT_TYPE.YELLOW_CARD,
        { transaction },
      );
      // A second yellow in the same match is a red
      if (yellows >= 2) {
        events.push(
          await liveRepository.createEvent(
            { ...base, type: MATCH_EVENT_TYPE.RED_CARD, isSecondYellow: true },
            { transaction },
          ),
        );
      }
    }
    await bump(match, await recomputeScore(match, { transaction }), { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.EVENT_ADDED,
      {
        eventIds: events.map((event) => event.uuid),
        type,
        team: team.name,
        player: player.user.fullName,
        assist: assist?.user.fullName ?? null,
        minute: eventMinute,
      },
      { transaction },
    );
    return events;
  });
  return {
    secondYellowRed: created.length > 1,
    ...(await liveState(await refreshed(matchUuid), tournament)),
  };
};

const undoLastEvent = async (actor, matchUuid) => {
  const { match, tournament } = await loadForScorer(actor, matchUuid);
  assertLive(match);
  await sequelize.transaction(async (transaction) => {
    const last = await liveRepository.findLastUndoableEvent(match.id, { transaction });
    if (!last) throw ApiError.conflict("There is nothing to undo");
    const ids = [last.id];
    // Undoing an automatic red also removes the second yellow that caused it
    if (last.isSecondYellow) {
      const yellow = await liveRepository.findLastPlayerYellow(match.id, last.playerUserId, {
        transaction,
      });
      if (yellow) ids.push(yellow.id);
    }
    await liveRepository.revertEvents(ids, { transaction });
    await bump(match, await recomputeScore(match, { transaction }), { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.EVENT_UNDONE,
      { eventId: last.uuid, type: last.type, count: ids.length },
      { transaction },
    );
  });
  return liveState(await refreshed(matchUuid), tournament);
};

// ---------- advancement ----------

const placeTeam = async (nextMatchId, slot, teamId, { transaction }) => {
  const next = await liveRepository.lockMatch(nextMatchId, { transaction });
  if (!next || next.status !== MATCH_STATUS.SCHEDULED) return;
  const side = slot === MATCH_SLOT.HOME ? "home" : "away";
  await bump(next, { [`${side}TeamId`]: teamId }, { transaction });
};

// Winner into the next round; semi-final loser into the third-place match
const advanceKnockout = async (match, winnerTeamId, { transaction }) => {
  if (match.stage !== MATCH_STAGE.KNOCKOUT || !winnerTeamId) return;
  if (match.nextMatchId)
    await placeTeam(match.nextMatchId, match.nextMatchSlot, winnerTeamId, { transaction });
  const loserTeamId = winnerTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId;
  const loserLabel = `Loser of M${match.matchNumber}`;
  const knockout = await matchRepository.findMatches(
    match.tournamentId,
    { stage: MATCH_STAGE.KNOCKOUT },
    { transaction },
  );
  const third = knockout.find(
    (item) =>
      item.isThirdPlace && [item.homePlaceholder, item.awayPlaceholder].includes(loserLabel),
  );
  if (third) {
    await placeTeam(
      third.id,
      third.homePlaceholder === loserLabel ? MATCH_SLOT.HOME : MATCH_SLOT.AWAY,
      loserTeamId,
      { transaction },
    );
  }
};

// When every group match is over, "A1"/"B2" seeds in the bracket become real teams
const fillKnockoutFromGroups = async (tournament, { transaction }) => {
  if (tournament.tournamentFormat !== TOURNAMENT_FORMAT.GROUP_KNOCKOUT) return;
  const { matches, tables } = await groupTables(tournament, { transaction });
  if (!matches.length || matches.some((match) => !DONE_STATUSES.includes(match.status))) return;
  const seeds = {};
  tables.forEach(({ group, rows }) =>
    rows.forEach((row) => {
      seeds[`${group.name}${row.position}`] = row.team.id;
    }),
  );
  const knockout = await matchRepository.findMatches(
    tournament.id,
    { stage: MATCH_STAGE.KNOCKOUT },
    { transaction },
  );
  for (const match of knockout) {
    const changes = {};
    if (match.homeSeed && !match.homeTeamId && seeds[match.homeSeed])
      changes.homeTeamId = seeds[match.homeSeed];
    if (match.awaySeed && !match.awayTeamId && seeds[match.awaySeed])
      changes.awayTeamId = seeds[match.awaySeed];
    if (Object.keys(changes).length && match.status === MATCH_STATUS.SCHEDULED) {
      await bump(match, changes, { transaction });
    }
  }
};

// ---------- results ----------

const declareResult = async (actor, matchUuid, { decidedBy, winnerTeamId, potmPlayerId }) => {
  const { match, tournament } = await loadForScorer(actor, matchUuid);
  assertLive(match);
  if (![MATCH_PERIOD.FULL_TIME, MATCH_PERIOD.FINISHED].includes(match.period))
    throw ApiError.conflict("Blow the final whistle (full time) before declaring the result");
  const winnerSide =
    winnerTeamId === match.homeTeam.uuid
      ? "home"
      : winnerTeamId === match.awayTeam.uuid
        ? "away"
        : null;
  if (winnerTeamId && !winnerSide) throw fieldError("winnerTeamId", "Choose one of the two teams");
  const result = ml.resolveResult({
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    isKnockout: match.stage === MATCH_STAGE.KNOCKOUT,
    playedExtraTime: match.period === MATCH_PERIOD.FINISHED,
    decidedBy,
    winnerSide,
  });
  if (result.error) throw fieldError("decidedBy", result.error);
  let potm = null;
  if (potmPlayerId) {
    potm = (await loadSquads(match)).get(potmPlayerId);
    if (!potm) throw fieldError("potmPlayerId", "Choose a player from either squad");
  }
  const winnerId = result.winnerSide ? match[`${result.winnerSide}TeamId`] : null;

  await sequelize.transaction(async (transaction) => {
    const locked = await liveRepository.lockMatch(match.id, { transaction });
    assertLive(locked);
    await bump(
      locked,
      {
        status: MATCH_STATUS.COMPLETED,
        period: MATCH_PERIOD.FINISHED,
        decidedBy: result.decidedBy,
        winnerTeamId: winnerId,
        potmUserId: potm?.userId ?? null,
        endedAt: new Date(),
        declaredBy: actor.id,
      },
      { transaction },
    );
    await advanceKnockout(match, winnerId, { transaction });
    await fillKnockoutFromGroups(tournament, { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.RESULT_DECLARED,
      {
        score: `${match.homeScore}-${match.awayScore}`,
        decidedBy: result.decidedBy,
        winner: winnerId ? match[`${result.winnerSide}Team`].name : null,
        potm: potm?.user.fullName ?? null,
      },
      { transaction },
    );
  });
  await createCardNotices(match, tournament);
  await matchEvent(MATCH_EVENT.RESULT_DECLARED, match.id, actor.id);
  return getMatchDetail(actor, matchUuid);
};

const awardMatch = async (actor, matchUuid, { type, winnerTeamId }) => {
  const { match, tournament } = await loadForManager(actor, matchUuid);
  if (![MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE].includes(match.status))
    throw ApiError.conflict("This match is already over");
  if (!match.homeTeamId || !match.awayTeamId)
    throw ApiError.conflict("Both teams must be known first");
  const side =
    winnerTeamId === match.homeTeam.uuid
      ? "home"
      : winnerTeamId === match.awayTeam.uuid
        ? "away"
        : null;
  if (!side) throw fieldError("winnerTeamId", "Choose the team that is awarded the match");
  const winnerId = match[`${side}TeamId`];
  const status = type === "forfeit" ? MATCH_STATUS.FORFEIT : MATCH_STATUS.WALKOVER;

  await sequelize.transaction(async (transaction) => {
    await bump(
      match,
      {
        status,
        period: MATCH_PERIOD.FINISHED,
        homeScore: side === "home" ? FIXTURE_RULES.AWARDED_GOALS : 0,
        awayScore: side === "away" ? FIXTURE_RULES.AWARDED_GOALS : 0,
        winnerTeamId: winnerId,
        decidedBy: DECIDED_BY.REGULAR,
        endedAt: new Date(),
        declaredBy: actor.id,
      },
      { transaction },
    );
    await advanceKnockout(match, winnerId, { transaction });
    await fillKnockoutFromGroups(tournament, { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.WALKOVER,
      { type, winner: match[`${side}Team`].name },
      { transaction },
    );
  });
  await matchEvent(MATCH_EVENT.RESULT_DECLARED, match.id, actor.id);
  return getMatchDetail(actor, matchUuid);
};

const cancelMatch = async (actor, matchUuid) => {
  const { match, tournament } = await loadForManager(actor, matchUuid);
  if (![MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE].includes(match.status))
    throw ApiError.conflict("This match is already over");
  await sequelize.transaction(async (transaction) => {
    await bump(match, { status: MATCH_STATUS.CANCELLED, endedAt: new Date() }, { transaction });
    await fillKnockoutFromGroups(tournament, { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.CANCELLED,
      {},
      { transaction },
    );
  });
  await matchEvent(MATCH_EVENT.CANCELLED, match.id, actor.id);
  return getMatchDetail(actor, matchUuid);
};

// ---------- reopen (admin) ----------

const FINISHED_RESULT_STATUSES = [
  MATCH_STATUS.COMPLETED,
  MATCH_STATUS.WALKOVER,
  MATCH_STATUS.FORFEIT,
];

/**
 * Takes a team back out of a later match it reached through this result.
 * Refused when that match has already started, because its result would depend on it.
 */
const unplaceTeam = async (laterMatch, side, { transaction }) => {
  if (!laterMatch) return;
  if (laterMatch.status !== MATCH_STATUS.SCHEDULED)
    throw ApiError.conflict(
      `Match M${laterMatch.matchNumber} has already started with this result, so it can't be reopened`,
    );
  await bump(laterMatch, { [`${side}TeamId`]: null }, { transaction });
};

// Undo what declaring the result changed elsewhere: knockout slots and group seeds
const undoAdvancement = async (match, tournament, { transaction }) => {
  const knockout = await matchRepository.findMatches(
    tournament.id,
    { stage: MATCH_STAGE.KNOCKOUT },
    { transaction },
  );
  if (match.stage === MATCH_STAGE.KNOCKOUT && match.winnerTeamId) {
    const next = knockout.find((item) => item.id === match.nextMatchId);
    if (next)
      await unplaceTeam(next, match.nextMatchSlot === MATCH_SLOT.HOME ? "home" : "away", {
        transaction,
      });
    const loserLabel = `Loser of M${match.matchNumber}`;
    const third = knockout.find(
      (item) =>
        item.isThirdPlace && [item.homePlaceholder, item.awayPlaceholder].includes(loserLabel),
    );
    if (third)
      await unplaceTeam(third, third.homePlaceholder === loserLabel ? "home" : "away", {
        transaction,
      });
  }
  // Group result changed: seeded slots go back to "Group A winner" placeholders
  if (
    match.stage === MATCH_STAGE.GROUP &&
    tournament.tournamentFormat === TOURNAMENT_FORMAT.GROUP_KNOCKOUT
  ) {
    for (const item of knockout) {
      for (const side of ["home", "away"]) {
        if (item[`${side}Seed`] && item[`${side}TeamId`])
          await unplaceTeam(item, side, { transaction });
      }
    }
  }
};

/**
 * Admin correction: puts a finished match back so the score can be fixed and the result
 * declared again. Played matches return to Live at the final whistle (events stay, undo works);
 * walkovers/forfeits return to Scheduled. Every reopen is written to the match log with a reason.
 */
const reopenResult = async (actor, matchUuid, { reason }) => {
  const { match, tournament } = await loadMatch(matchUuid);
  if (!isAdmin(actor)) throw ApiError.forbidden("Only admins can reopen a result");
  if (!FINISHED_RESULT_STATUSES.includes(match.status))
    throw ApiError.conflict("Only finished matches can be reopened");
  if ([TOURNAMENT_STATUS.COMPLETED, TOURNAMENT_STATUS.CANCELLED].includes(tournament.status))
    throw ApiError.conflict("The tournament is closed, so its results can't be reopened");

  await sequelize.transaction(async (transaction) => {
    const locked = await liveRepository.lockMatch(match.id, { transaction });
    if (!FINISHED_RESULT_STATUSES.includes(locked.status))
      throw ApiError.conflict("Only finished matches can be reopened");
    await undoAdvancement(locked, tournament, { transaction });
    // Captured before the update below changes the row
    const previous = {
      status: locked.status,
      score: `${locked.homeScore ?? 0}-${locked.awayScore ?? 0}`,
    };
    const wasPlayed = locked.status === MATCH_STATUS.COMPLETED;
    const score = wasPlayed ? await recomputeScore(locked, { transaction }) : {};
    // Declaring always sets "finished", so extra time is recognised from its period marker
    const events = wasPlayed ? await liveRepository.findMatchEvents(match.id, { transaction }) : [];
    const playedExtraTime = events.some(
      (event) =>
        event.type === MATCH_EVENT_TYPE.PERIOD && event.period === MATCH_PERIOD.EXTRA_FIRST_HALF,
    );
    await bump(
      locked,
      {
        status: wasPlayed ? MATCH_STATUS.LIVE : MATCH_STATUS.SCHEDULED,
        // Back to the final whistle: end of extra time if it was played, otherwise full time
        period: wasPlayed
          ? playedExtraTime
            ? MATCH_PERIOD.FINISHED
            : MATCH_PERIOD.FULL_TIME
          : MATCH_PERIOD.NOT_STARTED,
        homeScore: wasPlayed ? score.homeScore : null,
        awayScore: wasPlayed ? score.awayScore : null,
        decidedBy: null,
        winnerTeamId: null,
        potmUserId: null,
        endedAt: null,
        declaredBy: null,
      },
      { transaction },
    );
    await liveRepository.deleteOpenNoticesFromMatch(match.id, { transaction });
    await liveRepository.addLog(
      match.id,
      actor.id,
      MATCH_LOG_ACTION.RESULT_REOPENED,
      {
        reason,
        previousStatus: previous.status,
        previousScore: previous.score,
      },
      { transaction },
    );
  });
  await matchEvent(MATCH_EVENT.RESULT_REOPENED, match.id, actor.id);
  return getMatchDetail(actor, matchUuid);
};

// ---------- reads ----------

const getMatchDetail = async (viewer, matchUuid) => {
  const { match, tournament } = await loadMatch(matchUuid);
  assertViewable(viewer, tournament);
  const [state, potm, stream] = await Promise.all([
    liveState(match, tournament),
    match.potmUserId ? userRepository.findUserById(match.potmUserId) : null,
    streamService.getMatchStream(match, tournament),
  ]);
  return {
    ...presentMatch(match),
    ...state,
    potm: potm && {
      id: potm.uuid,
      fullName: potm.fullName,
      isVerified: potm.accountStatus === ACCOUNT_STATUS.VERIFIED,
      photoUrl: await storageService.getReadUrl(potm.photoKey),
    },
    tournament: {
      id: tournament.uuid,
      slug: tournament.slug,
      name: tournament.name,
      status: tournament.status,
    },
    settings: matchSettingsOf(tournament),
    stream,
    canScore: await canScore(viewer, tournament),
  };
};

// Light poll: unchanged since `since` → just the version
const getLive = async (viewer, matchUuid, { since }) => {
  const { match, tournament } = await loadMatch(matchUuid);
  assertViewable(viewer, tournament);
  if (since && since === match.version)
    return { id: match.uuid, version: match.version, unchanged: true };
  return liveState(match, tournament);
};

const presentMember = (member, noticesByUser) => ({
  id: member.user.uuid,
  fullName: member.user.fullName,
  jerseyNumber: member.jerseyNumber,
  position: member.position?.shortName ?? null,
  isCaptain: member.isCaptain,
  notices: (noticesByUser.get(member.userId) ?? []).map(presentNotice),
});

const getConsole = async (actor, matchUuid) => {
  const { match, tournament } = await loadForScorer(actor, matchUuid);
  const teamIds = [match.homeTeamId, match.awayTeamId].filter(Boolean);
  const [members, notices, logs, detail] = await Promise.all([
    teamIds.length ? liveRepository.findActiveMembers(teamIds) : [],
    teamIds.length ? liveRepository.findNotices(tournament.id, { teamIds }) : [],
    liveRepository.findLogs(match.id, { limit: CONSOLE_LOG_LIMIT }),
    getMatchDetail(actor, matchUuid),
  ]);
  // Notices from this match itself aren't "before the next match" yet
  const noticesByUser = new Map();
  notices
    .filter((notice) => notice.sourceMatchId !== match.id)
    .forEach((notice) => {
      if (!noticesByUser.has(notice.userId)) noticesByUser.set(notice.userId, []);
      noticesByUser.get(notice.userId).push(notice);
    });
  const squadOf = (teamId) =>
    members
      .filter((member) => member.teamId === teamId)
      .map((member) => presentMember(member, noticesByUser));
  return {
    match: detail,
    squads: {
      home: match.homeTeamId ? squadOf(match.homeTeamId) : [],
      away: match.awayTeamId ? squadOf(match.awayTeamId) : [],
    },
    logs: logs.map((log) => ({
      id: String(log.id),
      action: log.action,
      payload: log.payload,
      actor: log.actor && { id: log.actor.uuid, fullName: log.actor.fullName },
      createdAt: log.createdAt,
    })),
    canManage: canManageTournament(actor, tournament),
    canReopen: isAdmin(actor),
  };
};

// Scorer/organizer dashboard: live first, then upcoming
const listMyScoringMatches = async (user) => {
  const ids = [
    ...new Set([
      ...(await liveRepository.findScorerTournamentIds(user.id)),
      ...(await liveRepository.findOrganizedTournamentIds(user.id)),
    ]),
  ];
  const matches = await liveRepository.findUpcomingMatches(ids);
  return matches.map((match) => ({
    ...presentMatch(match),
    tournament: {
      id: match.tournament.uuid,
      slug: match.tournament.slug,
      name: match.tournament.name,
    },
  }));
};

module.exports = {
  changePeriod,
  addEvent,
  undoLastEvent,
  declareResult,
  awardMatch,
  cancelMatch,
  reopenResult,
  getMatchDetail,
  getLive,
  getConsole,
  listMyScoringMatches,
};
