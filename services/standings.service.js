// League and group tables, and top scorers / assists
const liveRepository = require("../repositories/live.repository");
const matchRepository = require("../repositories/match.repository");
const { findViewableTournament } = require("./tournamentAccess.service");
const cache = require("./cache.service");
const { CACHE_TTL } = require("../constants/cache.constants");
const ml = require("../utils/matchLogic");
const { presentPerson } = require("../utils/person");
const { TOURNAMENT_FORMAT } = require("../constants/tournament.constants");
const { MATCH_STAGE } = require("../constants/match.constants");

const LEADERS_LIMIT = 10;

// Group tables, keyed by group name, from group-stage matches
const groupTables = async (tournament, { transaction } = {}) => {
  const groups = await matchRepository.findGroups(tournament.id, { transaction });
  const matches = await matchRepository.findMatches(
    tournament.id,
    { stage: MATCH_STAGE.GROUP },
    { transaction },
  );
  const points = {
    win: tournament.pointsWin,
    draw: tournament.pointsDraw,
    loss: tournament.pointsLoss,
  };
  return {
    matches,
    tables: groups.map((group) => ({
      group,
      rows: ml.computeStandings(
        group.groupTeams.map((groupTeam) => groupTeam.team),
        matches.filter((match) => match.groupId === group.id),
        points,
      ),
    })),
  };
};

const presentRow = (row) => ({
  position: row.position,
  team: { id: row.team.uuid, name: row.team.name, shortName: row.team.shortName },
  played: row.played,
  won: row.won,
  drawn: row.drawn,
  lost: row.lost,
  goalsFor: row.goalsFor,
  goalsAgainst: row.goalsAgainst,
  goalDifference: row.goalDifference,
  points: row.points,
  form: row.form,
});

const computeStandings = async (tournament) => {
  const points = {
    win: tournament.pointsWin,
    draw: tournament.pointsDraw,
    loss: tournament.pointsLoss,
  };
  if (tournament.tournamentFormat === TOURNAMENT_FORMAT.LEAGUE) {
    const matches = await matchRepository.findMatches(tournament.id, { stage: MATCH_STAGE.LEAGUE });
    const teamMap = new Map();
    matches.forEach((match) =>
      [match.homeTeam, match.awayTeam].forEach((team) => team && teamMap.set(team.id, team)),
    );
    return {
      tables: [
        {
          group: null,
          qualifiers: null,
          rows: ml.computeStandings([...teamMap.values()], matches, points).map(presentRow),
        },
      ],
    };
  }
  if (
    [TOURNAMENT_FORMAT.GROUP_LEAGUE, TOURNAMENT_FORMAT.GROUP_KNOCKOUT].includes(
      tournament.tournamentFormat,
    )
  ) {
    const { tables } = await groupTables(tournament);
    return {
      tables: tables.map(({ group, rows }) => ({
        group: { id: group.uuid, name: group.name },
        qualifiers: tournament.qualifiersPerGroup,
        rows: rows.map(presentRow),
      })),
    };
  }
  return { tables: [] };
};

const computeLeaders = async (tournament) => {
  const goals = await liveRepository.findScoringEvents(tournament.id);
  const tally = (pick) => {
    const counts = new Map();
    goals.forEach((event) => {
      const person = pick(event);
      if (!person) return;
      const entry = counts.get(person.id) ?? {
        player: presentPerson(person),
        team: event.team,
        count: 0,
      };
      entry.count += 1;
      counts.set(person.id, entry);
    });
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.player.fullName.localeCompare(b.player.fullName))
      .slice(0, LEADERS_LIMIT)
      .map((entry) => ({
        player: entry.player,
        team: { id: entry.team.uuid, name: entry.team.name, shortName: entry.team.shortName },
        count: entry.count,
      }));
  };
  return { scorers: tally((event) => event.player), assists: tally((event) => event.assist) };
};

// Cached per tournament; any change to its matches, teams or events clears it (cacheInvalidation)
const getStandings = async (viewer, tournamentId) => {
  const tournament = await findViewableTournament(viewer, tournamentId);
  return cache.rememberForTournament(tournament.id, "standings", CACHE_TTL.TOURNAMENT_READS, () =>
    computeStandings(tournament),
  );
};

const getLeaders = async (viewer, tournamentId) => {
  const tournament = await findViewableTournament(viewer, tournamentId);
  return cache.rememberForTournament(tournament.id, "leaders", CACHE_TTL.TOURNAMENT_READS, () =>
    computeLeaders(tournament),
  );
};

module.exports = { groupTables, getStandings, getLeaders, computeStandings };
