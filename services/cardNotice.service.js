// Card notices: red cards and yellow-card thresholds, shown before a player's next match
const liveRepository = require("../repositories/live.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const {
  canManageTournament,
  canScore,
  findViewableTournament,
} = require("./tournamentAccess.service");
const { matchSettingsOf } = require("./fixtureCommon.service");
const notificationService = require("./notification.service");
const { NOTIFICATION_TYPE } = require("../constants/notification.constants");
const ApiError = require("../utils/ApiError");
const { presentPerson } = require("../utils/person");
const { CARD_NOTICE_REASON, MATCH_EVENT_TYPE } = require("../constants/match.constants");

const presentNotice = (notice) => ({
  id: notice.uuid,
  reason: notice.reason,
  yellowCount: notice.yellowCount,
  player: presentPerson(notice.player),
  team: notice.team && { id: notice.team.uuid, name: notice.team.name },
  sourceMatch: notice.sourceMatch && {
    id: notice.sourceMatch.uuid,
    matchNumber: notice.sourceMatch.matchNumber,
  },
  handledAt: notice.handledAt,
  createdAt: notice.createdAt,
});

// ---------- access ----------

// Red cards and yellow thresholds from a finished match become notices for the next match
const notifyCardNotices = async (match, tournament, created) => {
  if (!created.length) return;
  const staff = [tournament.organizerId, ...(await notificationService.scorersOf(tournament.id))];
  const captains = await notificationService.captainsOf([match.homeTeamId, match.awayTeamId]);
  await Promise.all(
    created.map(({ event, text }) =>
      notificationService.notify({
        type: NOTIFICATION_TYPE.CARD_NOTICE,
        userIds: [...staff, captains.get(event.teamId)],
        title: `Card notice: ${event.player?.fullName ?? "A player"} (${event.team?.name ?? "team"})`,
        body: `${text} Decide before their next match.`,
        link: notificationService.links.match(match),
        data: { matchId: match.uuid, tournamentId: tournament.uuid },
      }),
    ),
  );
};

const createCardNotices = async (match, tournament) => {
  const created = [];
  const events = await liveRepository.findMatchEvents(match.id);
  const reds = events.filter((event) => event.type === MATCH_EVENT_TYPE.RED_CARD);
  for (const red of reds) {
    const isNew = await liveRepository.createNoticeIfMissing({
      tournamentId: tournament.id,
      teamId: red.teamId,
      userId: red.playerUserId,
      reason: CARD_NOTICE_REASON.RED_CARD,
      sourceMatchId: match.id,
    });
    if (isNew) created.push({ event: red, text: "Red card." });
  }
  const yellowPlayers = [
    ...new Map(
      events
        .filter((event) => event.type === MATCH_EVENT_TYPE.YELLOW_CARD)
        .map((event) => [event.playerUserId, event]),
    ).values(),
  ];
  const totals = await liveRepository.countTournamentYellows(
    tournament.id,
    yellowPlayers.map((event) => event.playerUserId),
  );
  const threshold = matchSettingsOf(tournament).yellowCardNoticeThreshold;
  const thisMatch = events.reduce((counts, event) => {
    if (event.type === MATCH_EVENT_TYPE.YELLOW_CARD)
      counts[event.playerUserId] = (counts[event.playerUserId] ?? 0) + 1;
    return counts;
  }, {});
  for (const event of yellowPlayers) {
    const total = totals[event.playerUserId] ?? 0;
    const before = total - thisMatch[event.playerUserId];
    // Notice each time the running total crosses a multiple of the threshold
    if (Math.floor(total / threshold) > Math.floor(before / threshold)) {
      const isNew = await liveRepository.createNoticeIfMissing({
        tournamentId: tournament.id,
        teamId: event.teamId,
        userId: event.playerUserId,
        reason: CARD_NOTICE_REASON.YELLOW_CARDS,
        yellowCount: total,
        sourceMatchId: match.id,
      });
      if (isNew) created.push({ event, text: `${total} yellow cards in this tournament.` });
    }
  }
  await notifyCardNotices(match, tournament, created);
};

const listCardNotices = async (actor, tournamentId, { all }) => {
  const tournament = await findViewableTournament(actor, tournamentId);
  if (!(await canScore(actor, tournament)))
    throw ApiError.forbidden("Only the organizer and scorers see card notices");
  const notices = await liveRepository.findNotices(tournament.id, { openOnly: !all });
  return notices.map(presentNotice);
};

const handleCardNotice = async (actor, noticeUuid) => {
  const notice = await liveRepository.findNoticeByUuid(noticeUuid);
  if (!notice) throw ApiError.notFound("Notice not found");
  const tournament = await tournamentRepository.findTournamentById(notice.tournamentId);
  if (!canManageTournament(actor, tournament))
    throw ApiError.forbidden("Only the organizer can handle notices");
  if (!notice.handledAt) await notice.update({ handledAt: new Date(), handledBy: actor.id });
  return presentNotice(notice);
};

module.exports = { presentNotice, createCardNotices, listCardNotices, handleCardNotice };
