// The live state of a match (score, period, events) shared by the API, the live cache and
// Socket.IO pushes. Cached per match and rebuilt after every change, so a crowd polling or
// watching one match costs almost no database work.
const liveRepository = require("../repositories/live.repository");
const matchRepository = require("../repositories/match.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const cache = require("./cache.service");
const realtime = require("./realtime.service");
const { assertViewable, isPubliclyVisible } = require("./tournamentAccess.service");
const { matchSettingsOf } = require("./fixtureCommon.service");
const ApiError = require("../utils/ApiError");
const ml = require("../utils/matchLogic");
const { presentPerson } = require("../utils/person");
const { addJob, registerHandler } = require("../jobs/queue");
const { QUEUE, JOB } = require("../constants/job.constants");
const { CACHE_TTL } = require("../constants/cache.constants");
const { SOCKET_EVENT, matchRoom } = require("../constants/realtime.constants");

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

// The running minute and server time are added when the state is sent, so cached state stays valid
const withClock = (state, settings, now = new Date()) => ({
  ...state,
  minute: ml.currentMinute(state.period, state.periodStartedAt, settings, now),
  serverTime: now,
});

const baseState = async (match) => {
  const events = await liveRepository.findMatchEvents(match.id);
  return {
    id: match.uuid,
    status: match.status,
    period: match.period,
    periodStartedAt: match.periodStartedAt,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    decidedBy: match.decidedBy,
    winnerTeamId: match.winnerTeam?.uuid ?? null,
    version: match.version,
    events: events.map(presentEvent),
  };
};

const liveState = async (match, tournament) =>
  withClock(await baseState(match), matchSettingsOf(tournament));

// ---------- cache ----------

const liveKey = (matchUuid) => `live:${matchUuid}`;

// What a cached entry holds: the state, the clock settings and who may see it
const buildEntry = async (match, tournament) => ({
  state: await baseState(match),
  settings: matchSettingsOf(tournament),
  isPublic: isPubliclyVisible(tournament),
});

const storeEntry = async (match, tournament) => {
  const entry = await buildEntry(match, tournament);
  await cache.set(liveKey(match.uuid), entry, CACHE_TTL.LIVE);
  return entry;
};

/**
 * Light poll: `since` = the version the client has. Public matches are answered from the cache;
 * drafts (organizer previews) always check access against the database.
 */
const getCachedLive = async (viewer, matchUuid, { since } = {}) => {
  let entry = await cache.get(liveKey(matchUuid));
  if (!entry?.isPublic) {
    const { match, tournament } = await loadMatch(matchUuid);
    assertViewable(viewer, tournament);
    entry = await storeEntry(match, tournament);
  }
  if (since && since === entry.state.version)
    return { id: entry.state.id, version: entry.state.version, unchanged: true };
  return withClock(entry.state, entry.settings);
};

// ---------- push ----------

// Queue worker: rebuild the cache and push the new state to everyone watching the match
const publishLive = async ({ matchUuid }) => {
  const match = await matchRepository.findMatchByUuid(matchUuid);
  if (!match) {
    await cache.del(liveKey(matchUuid));
    return;
  }
  const tournament = await tournamentRepository.findTournamentById(match.tournamentId);
  const entry = await storeEntry(match, tournament);
  if (entry.isPublic)
    realtime.emitToRoom(
      matchRoom(matchUuid),
      SOCKET_EVENT.MATCH_UPDATE,
      withClock(entry.state, entry.settings),
    );
};

registerHandler(QUEUE.NOTIFY, JOB.PUBLISH_LIVE, publishLive);

// Called (after commit) whenever a match row changes
const invalidateLive = async (matchUuid) => {
  await cache.del(liveKey(matchUuid));
  await addJob(QUEUE.NOTIFY, JOB.PUBLISH_LIVE, { matchUuid });
};

module.exports = {
  presentEvent,
  loadMatch,
  liveState,
  withClock,
  getCachedLive,
  publishLive,
  invalidateLive,
};
