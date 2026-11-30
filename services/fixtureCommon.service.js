// Shared by fixture generation, scheduling and live scoring: presenters, settings and checks
const matchRepository = require("../repositories/match.repository");
const teamRepository = require("../repositories/team.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const ApiError = require("../utils/ApiError");
const fx = require("../utils/fixtures");
const { TEAM_STATUS } = require("../constants/team.constants");
const { TOURNAMENT_FORMAT, TOURNAMENT_STATUS } = require("../constants/tournament.constants");
const {
  DEFAULT_YELLOW_CARD_NOTICE_THRESHOLD,
  defaultExtraTimeHalfMinutes,
  defaultHalfMinutes,
} = require("../constants/match.constants");

const GROUP_FORMATS = [TOURNAMENT_FORMAT.GROUP_LEAGUE, TOURNAMENT_FORMAT.GROUP_KNOCKOUT];

const CLOSED_STATUSES = [TOURNAMENT_STATUS.COMPLETED, TOURNAMENT_STATUS.CANCELLED];

const fieldError = (field, message) => ApiError.badRequest(message, [{ field, message }]);

// ---------- settings ----------

// Match settings with game-format defaults filled in
const matchSettingsOf = (tournament) => {
  const playersPerSide = tournament.gameFormat?.playersPerSide;
  return {
    halfMinutes: tournament.halfMinutes ?? defaultHalfMinutes(playersPerSide),
    extraTimeHalfMinutes:
      tournament.extraTimeHalfMinutes ?? defaultExtraTimeHalfMinutes(playersPerSide),
    yellowCardNoticeThreshold:
      tournament.yellowCardNoticeThreshold ?? DEFAULT_YELLOW_CARD_NOTICE_THRESHOLD,
  };
};

const durationOf = (tournament) => fx.matchDurationMinutes(matchSettingsOf(tournament).halfMinutes);

// ---------- presenters ----------

const presentTeamRef = (team) =>
  team && { id: team.uuid, name: team.name, shortName: team.shortName };

const presentMatch = (match) => ({
  id: match.uuid,
  matchNumber: match.matchNumber,
  stage: match.stage,
  group: match.group && { id: match.group.uuid, name: match.group.name },
  roundNumber: match.roundNumber,
  roundName: match.roundName,
  isThirdPlace: match.isThirdPlace,
  homeTeam: presentTeamRef(match.homeTeam),
  awayTeam: presentTeamRef(match.awayTeam),
  homePlaceholder: match.homePlaceholder,
  awayPlaceholder: match.awayPlaceholder,
  ground: match.ground && { id: match.ground.uuid, name: match.ground.name },
  scheduledAt: match.scheduledAt,
  status: match.status,
  period: match.period,
  homeScore: match.homeScore,
  awayScore: match.awayScore,
  decidedBy: match.decidedBy,
  winnerTeamId: match.winnerTeam?.uuid ?? null,
  nextMatch: match.nextMatch && {
    id: match.nextMatch.uuid,
    matchNumber: match.nextMatch.matchNumber,
    slot: match.nextMatchSlot,
  },
  version: match.version,
});

const presentGroup = (group) => ({
  id: group.uuid,
  name: group.name,
  teams: group.groupTeams.map((groupTeam) => presentTeamRef(groupTeam.team)),
});

// ---------- helpers ----------

// Only confirmed teams with a locked squad can play
const findEligibleTeams = async (tournamentId) => {
  const teams = await teamRepository.findTeamsByTournament(tournamentId, {
    statuses: [TEAM_STATUS.CONFIRMED],
  });
  return teams.filter((team) => team.isSquadLocked);
};

const assertOpenTournament = (tournament) => {
  if (CLOSED_STATUSES.includes(tournament.status))
    throw ApiError.badRequest("This tournament has ended. Fixtures can't be changed.");
  if (!tournament.tournamentFormat)
    throw fieldError("tournamentFormat", "Choose the tournament format first");
};

const assertNoStartedMatches = async (tournament, { transaction } = {}) => {
  if (await matchRepository.countStartedMatches(tournament.id, { transaction })) {
    throw ApiError.conflict("Matches have already started, so fixtures can't be regenerated");
  }
};

const assertGroupFormat = (tournament) => {
  if (!GROUP_FORMATS.includes(tournament.tournamentFormat))
    throw ApiError.badRequest("This tournament doesn't use groups");
};

// Resolves team uuids to eligible team rows (all must be confirmed + locked)
const resolveEligibleTeams = (uuids, eligible, field) => {
  const byUuid = new Map(eligible.map((team) => [team.uuid, team]));
  return uuids.map((uuid) => {
    const team = byUuid.get(uuid);
    if (!team) throw fieldError(field, "Only confirmed teams with a locked squad can be used");
    return team;
  });
};

const resolveGround = async (tournament, groundUuid, { transaction } = {}) => {
  if (!groundUuid) return null;
  const grounds = await tournamentRepository.findGrounds(tournament.id, { transaction });
  const ground = grounds.find((item) => item.uuid === groundUuid);
  if (!ground) throw fieldError("groundId", "Choose one of this tournament's grounds");
  return ground;
};

// ---------- groups ----------

module.exports = {
  GROUP_FORMATS,
  fieldError,
  matchSettingsOf,
  durationOf,
  presentTeamRef,
  presentMatch,
  presentGroup,
  findEligibleTeams,
  assertOpenTournament,
  assertNoStartedMatches,
  assertGroupFormat,
  resolveEligibleTeams,
  resolveGround,
};
