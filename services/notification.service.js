const config = require("../config/env");
const notificationRepository = require("../repositories/notification.repository");
const matchRepository = require("../repositories/match.repository");
const userRepository = require("../repositories/user.repository");
const emailService = require("./email.service");
const realtime = require("./realtime.service");
const emailTemplates = require("../utils/emailTemplates");
const ApiError = require("../utils/ApiError");
const { buildPaginationMeta } = require("../utils/pagination");
const { addJob, registerHandler } = require("../jobs/queue");
const { QUEUE, JOB } = require("../constants/job.constants");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { MATCH_STATUS } = require("../constants/match.constants");
const { STAFF_ROLE } = require("../constants/team.constants");
const {
  EMAIL_GROUP,
  EMAIL_GROUP_BY_TYPE,
  NOTIFICATION_RULES,
  NOTIFICATION_TYPE,
} = require("../constants/notification.constants");
const { SOCKET_EVENT } = require("../constants/realtime.constants");

// ---------- presenters ----------

const presentNotification = (notification) => ({
  id: notification.uuid,
  type: notification.type,
  title: notification.title,
  body: notification.body,
  link: notification.link,
  data: notification.data ?? null,
  isRead: Boolean(notification.readAt),
  readAt: notification.readAt,
  createdAt: notification.createdAt,
});

const presentSettings = (user) => ({
  emailMatchUpdates: user.emailMatchUpdates,
  emailTeamUpdates: user.emailTeamUpdates,
  emailAwardUpdates: user.emailAwardUpdates,
});

// ---------- links (frontend paths) ----------

const links = {
  dashboard: () => "/dashboard",
  tournament: (tournament) => `/tournaments/${tournament.slug ?? tournament.uuid}`,
  manageTournament: (tournament) => `/dashboard/tournaments/${tournament.uuid}`,
  team: (team) => `/teams/${team.uuid}`,
  match: (match) => `/matches/${match.uuid}`,
};

// ---------- sending ----------

const uniqueIds = (ids, excludeUserId) => [
  ...new Set(ids.filter((id) => id && id !== excludeUserId)),
];

// Optional emails go to verified accounts that keep that group switched on
const wantsEmail = (user, type) => {
  const group = EMAIL_GROUP_BY_TYPE[type];
  return Boolean(
    group && user.email && user.accountStatus === ACCOUNT_STATUS.VERIFIED && user[group],
  );
};

// Queue worker: stores one row per recipient, pushes it to their open tabs, queues opted-in emails
const deliver = async ({ type, userIds, title, body = null, link = null, data = null }) => {
  const recipients = (await notificationRepository.findRecipients(userIds)).filter(
    (user) => user.accountStatus !== ACCOUNT_STATUS.BLOCKED,
  );
  if (!recipients.length) return 0;

  const rows = await notificationRepository.createNotifications(
    recipients.map((user) => ({ userId: user.id, type, title, body, link, data })),
  );
  const userById = new Map(recipients.map((user) => [user.id, user]));
  rows.forEach((row) =>
    realtime.emitToUser(userById.get(row.userId).uuid, SOCKET_EVENT.NOTIFICATION, {
      notification: presentNotification(row),
    }),
  );

  await Promise.all(
    recipients
      .filter((user) => wantsEmail(user, type))
      .map((user) =>
        emailService.queueEmail({
          to: user.email,
          ...emailTemplates.notificationEmail({
            fullName: user.fullName,
            title,
            body,
            url: link ? `${config.appUrl}${link}` : config.appUrl,
          }),
        }),
      ),
  );
  return rows.length;
};

registerHandler(QUEUE.NOTIFY, JOB.NOTIFY, deliver);

/**
 * Called by other services after their transaction commits. Never throws and never waits for
 * delivery: recipients are written by the queue worker. The person who caused the event is skipped.
 */
const notify = async ({ type, userIds, excludeUserId, title, body, link, data }) => {
  const ids = uniqueIds(userIds, excludeUserId);
  if (!ids.length) return;
  await addJob(QUEUE.NOTIFY, JOB.NOTIFY, { type, userIds: ids, title, body, link, data });
};

// For code that runs inside a caller's transaction: notify only once it commits
const notifyAfterCommit = (transaction, payload) =>
  transaction ? transaction.afterCommit(() => notify(payload)) : notify(payload);

// ---------- recipient helpers for other services ----------

const squadsOf = (teamIds) => notificationRepository.findSquadUserIds(teamIds.filter(Boolean));
// Map of team id → captain's user id
const captainsOf = async (teamIds) =>
  new Map(
    (await notificationRepository.findTeamCaptains(teamIds.filter(Boolean))).map((team) => [
      team.id,
      team.captainUserId,
    ]),
  );
const scorersOf = (tournamentId) =>
  notificationRepository.findStaffUserIds(tournamentId, [STAFF_ROLE.SCORER]);
const staffOf = (tournamentId) => notificationRepository.findStaffUserIds(tournamentId);
const tournamentTeamIds = (tournamentId, statuses) =>
  notificationRepository.findTeamIdsByTournament(tournamentId, statuses);

// ---------- kick-off reminders ----------

const REMINDER_MS = NOTIFICATION_RULES.REMINDER_MINUTES_BEFORE * 60 * 1000;

const matchTitle = (match) =>
  match.homeTeam && match.awayTeam
    ? `${match.homeTeam.name} vs ${match.awayTeam.name}`
    : `Match ${match.matchNumber}`;

/**
 * Queues a reminder 60 min before kick-off. A changed time just queues a new one: the job
 * checks the match still has the same time and is still scheduled, so stale reminders do nothing.
 */
const scheduleMatchReminder = async (match) => {
  if (!match?.scheduledAt || match.status !== MATCH_STATUS.SCHEDULED) return;
  const kickOff = new Date(match.scheduledAt).getTime();
  const delay = kickOff - REMINDER_MS - Date.now();
  if (delay < 0) return;
  await addJob(
    QUEUE.NOTIFY,
    JOB.MATCH_REMINDER,
    { matchId: match.id, scheduledAt: kickOff },
    { delay, jobId: `match-reminder-${match.id}-${kickOff}` },
  );
};

const sendMatchReminder = async ({ matchId, scheduledAt }) => {
  const match = await matchRepository.findMatchById(matchId);
  const isStillDue =
    match &&
    match.status === MATCH_STATUS.SCHEDULED &&
    match.scheduledAt?.getTime() === scheduledAt &&
    match.homeTeamId &&
    match.awayTeamId;
  if (!isStillDue) return 0;

  const userIds = [
    ...(await squadsOf([match.homeTeamId, match.awayTeamId])),
    ...(await scorersOf(match.tournamentId)),
  ];
  return deliver({
    type: NOTIFICATION_TYPE.MATCH_REMINDER,
    userIds: uniqueIds(userIds),
    title: `Kick-off in ${NOTIFICATION_RULES.REMINDER_MINUTES_BEFORE} minutes: ${matchTitle(match)}`,
    body: [match.tournament?.name, match.ground?.name].filter(Boolean).join(" · ") || null,
    link: links.match(match),
    data: { matchId: match.uuid },
  });
};

registerHandler(QUEUE.NOTIFY, JOB.MATCH_REMINDER, sendMatchReminder);

// ---------- API ----------

const listNotifications = async (user, { page = 1, pageSize, unreadOnly = false }) => {
  const size = Math.min(
    pageSize ?? NOTIFICATION_RULES.PAGE_SIZE_DEFAULT,
    NOTIFICATION_RULES.PAGE_SIZE_MAX,
  );
  const [{ rows, count }, unreadCount] = await Promise.all([
    notificationRepository.findUserNotificationsPage(user.id, {
      unreadOnly,
      limit: size,
      offset: (page - 1) * size,
    }),
    notificationRepository.countUnread(user.id),
  ]);
  return {
    items: rows.map(presentNotification),
    meta: { ...buildPaginationMeta({ page, pageSize: size, total: count }), unreadCount },
  };
};

const getUnreadCount = async (user) => ({
  unreadCount: await notificationRepository.countUnread(user.id),
});

const markNotificationRead = async (user, notificationUuid) => {
  const notification = await notificationRepository.findUserNotification(user.id, notificationUuid);
  if (!notification) throw ApiError.notFound("Notification not found");
  return presentNotification(await notificationRepository.markRead(notification));
};

const markAllNotificationsRead = async (user) => {
  await notificationRepository.markAllRead(user.id);
  return { unreadCount: 0 };
};

const getSettings = (user) => presentSettings(user);

const updateSettings = async (user, changes) => {
  const allowed = Object.values(EMAIL_GROUP);
  const update = Object.fromEntries(
    Object.entries(changes).filter(([key]) => allowed.includes(key)),
  );
  await userRepository.updateUser(user, update);
  return presentSettings(user);
};

module.exports = {
  notify,
  notifyAfterCommit,
  deliver,
  links,
  matchTitle,
  squadsOf,
  captainsOf,
  scorersOf,
  staffOf,
  tournamentTeamIds,
  scheduleMatchReminder,
  sendMatchReminder,
  wantsEmail,
  presentNotification,
  listNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  getSettings,
  updateSettings,
};
