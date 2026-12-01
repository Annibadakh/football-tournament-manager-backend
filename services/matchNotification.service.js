// Schedule, result and tournament notifications. Services call these with ids only, after their
// transaction commits; the queue worker loads fresh data, finds the recipients and writes the text,
// so a request never waits for it and never fails because of it.
const matchRepository = require("../repositories/match.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const notificationService = require("./notification.service");
const { addJob, registerHandler } = require("../jobs/queue");
const { formatKickoff } = require("../utils/date");
const { QUEUE, JOB } = require("../constants/job.constants");
const { NOTIFICATION_TYPE } = require("../constants/notification.constants");
const { LIVE_TEAM_STATUSES, SLOT_TEAM_STATUSES } = require("../constants/team.constants");
const { MATCH_STATUS } = require("../constants/match.constants");

const MATCH_EVENT = Object.freeze({
  ADDED: "added",
  RESCHEDULED: "rescheduled",
  CANCELLED: "cancelled",
  REMOVED: "removed",
  RESULT_DECLARED: "result-declared",
  RESULT_REOPENED: "result-reopened",
});

const TOURNAMENT_EVENT = Object.freeze({
  FIXTURES_PUBLISHED: "fixtures-published",
  MATCHES_SCHEDULED: "matches-scheduled",
  CANCELLED: "cancelled",
});

const { links, matchTitle, notify, squadsOf } = notificationService;

const whereAndWhen = (match) =>
  [match.scheduledAt && formatKickoff(match.scheduledAt), match.ground?.name]
    .filter(Boolean)
    .join(" · ");

const scoreLine = (match) =>
  `${match.homeTeam?.name ?? "Home"} ${match.homeScore ?? 0}–${match.awayScore ?? 0} ${match.awayTeam?.name ?? "Away"}`;

// ---------- match events ----------

const MATCH_MESSAGES = {
  [MATCH_EVENT.ADDED]: (match) => ({
    type: NOTIFICATION_TYPE.FIXTURES_PUBLISHED,
    title: `New match: ${matchTitle(match)}`,
    body: [match.tournament.name, whereAndWhen(match)].filter(Boolean).join(" · "),
  }),
  [MATCH_EVENT.RESCHEDULED]: (match) => ({
    type: NOTIFICATION_TYPE.MATCH_RESCHEDULED,
    title: `Match updated: ${matchTitle(match)}`,
    body: `Now ${whereAndWhen(match) || "to be scheduled"} (${match.tournament.name}).`,
  }),
  [MATCH_EVENT.CANCELLED]: (match) => ({
    type: NOTIFICATION_TYPE.MATCH_CANCELLED,
    title: `Match cancelled: ${matchTitle(match)}`,
    body: `${match.tournament.name}. The organizer will share any replacement fixture.`,
  }),
  [MATCH_EVENT.RESULT_DECLARED]: (match) => ({
    type: NOTIFICATION_TYPE.RESULT_DECLARED,
    title: `Full time: ${scoreLine(match)}`,
    body:
      match.status === MATCH_STATUS.COMPLETED
        ? match.tournament.name
        : `${match.winnerTeam?.name ?? "A team"} awarded the match (${match.tournament.name}).`,
  }),
  [MATCH_EVENT.RESULT_REOPENED]: (match) => ({
    type: NOTIFICATION_TYPE.RESULT_REOPENED,
    title: `Result reopened: ${matchTitle(match)}`,
    body: `An admin is correcting this result (${match.tournament.name}).`,
  }),
};

const sendMatchEvent = async ({ event, matchId, actorId, snapshot }) => {
  // A removed match no longer exists, so the caller sends what we need
  const match = snapshot ?? (await matchRepository.findMatchById(matchId));
  if (!match?.homeTeamId && !match?.awayTeamId) return;
  const message =
    event === MATCH_EVENT.REMOVED
      ? MATCH_MESSAGES[MATCH_EVENT.CANCELLED](match)
      : MATCH_MESSAGES[event](match);

  await notify({
    ...message,
    userIds: await squadsOf([match.homeTeamId, match.awayTeamId]),
    excludeUserId: actorId,
    link: event === MATCH_EVENT.REMOVED ? links.tournament(match.tournament) : links.match(match),
    data: { matchId: match.uuid, tournamentId: match.tournament.uuid },
  });
  if (event === MATCH_EVENT.ADDED || event === MATCH_EVENT.RESCHEDULED)
    await notificationService.scheduleMatchReminder(match);
};

registerHandler(QUEUE.NOTIFY, JOB.MATCH_EVENT, sendMatchEvent);

const matchEvent = (event, matchId, actorId, snapshot) =>
  addJob(QUEUE.NOTIFY, JOB.MATCH_EVENT, { event, matchId, actorId, snapshot });

// Plain data for a match about to be deleted
const snapshotMatch = (match, tournament) => ({
  uuid: match.uuid,
  matchNumber: match.matchNumber,
  homeTeamId: match.homeTeamId,
  awayTeamId: match.awayTeamId,
  homeTeam: match.homeTeam && { name: match.homeTeam.name },
  awayTeam: match.awayTeam && { name: match.awayTeam.name },
  tournament: { uuid: tournament.uuid, slug: tournament.slug, name: tournament.name },
});

// ---------- tournament events ----------

const sendTournamentEvent = async ({ event, tournamentId, actorId }) => {
  const tournament = await tournamentRepository.findTournamentById(tournamentId);
  if (!tournament) return;
  const link = links.tournament(tournament);

  if (event === TOURNAMENT_EVENT.CANCELLED) {
    const teamIds = await notificationService.tournamentTeamIds(tournament.id, LIVE_TEAM_STATUSES);
    return notify({
      type: NOTIFICATION_TYPE.TOURNAMENT_CANCELLED,
      userIds: [
        ...(await squadsOf(teamIds)),
        ...(await notificationService.staffOf(tournament.id)),
      ],
      excludeUserId: actorId,
      title: `${tournament.name} has been cancelled`,
      body: "Contact the organizer about entry fees and any updates.",
      link,
      data: { tournamentId: tournament.uuid },
    });
  }

  const teamIds = await notificationService.tournamentTeamIds(tournament.id, SLOT_TEAM_STATUSES);
  const matches = await matchRepository.findMatches(tournament.id, {
    status: MATCH_STATUS.SCHEDULED,
  });
  await Promise.all(matches.map((match) => notificationService.scheduleMatchReminder(match)));
  const scheduled = matches.filter((match) => match.scheduledAt).length;
  await notify({
    type: NOTIFICATION_TYPE.FIXTURES_PUBLISHED,
    userIds: [
      ...(await squadsOf(teamIds)),
      ...(await notificationService.scorersOf(tournament.id)),
    ],
    excludeUserId: actorId,
    title:
      event === TOURNAMENT_EVENT.FIXTURES_PUBLISHED
        ? `Fixtures are out for ${tournament.name}`
        : `Match times are set for ${tournament.name}`,
    body: scheduled
      ? `${scheduled} of ${matches.length} matches have a kick-off time. Check when you play.`
      : "Kick-off times will follow.",
    link,
    data: { tournamentId: tournament.uuid },
  });
};

registerHandler(QUEUE.NOTIFY, JOB.TOURNAMENT_EVENT, sendTournamentEvent);

const tournamentEvent = (event, tournamentId, actorId) =>
  addJob(QUEUE.NOTIFY, JOB.TOURNAMENT_EVENT, { event, tournamentId, actorId });

module.exports = {
  MATCH_EVENT,
  TOURNAMENT_EVENT,
  matchEvent,
  tournamentEvent,
  snapshotMatch,
  sendMatchEvent,
  sendTournamentEvent,
};
