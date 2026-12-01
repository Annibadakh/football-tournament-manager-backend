// Stored as TINYINT; the frontend picks an icon per type
const NOTIFICATION_TYPE = Object.freeze({
  // Teams & registration
  TEAM_REQUEST_RECEIVED: 1,
  TEAM_REQUEST_APPROVED: 2,
  TEAM_REQUEST_REJECTED: 3,
  CAPTAIN_ASSIGNED: 4,
  SQUAD_INVITE: 5,
  STAFF_INVITE: 6,
  SQUAD_INVITE_ACCEPTED: 7,
  SQUAD_INVITE_DECLINED: 8,
  PAYMENT_RECEIVED: 9,
  // Matches & schedule
  FIXTURES_PUBLISHED: 20,
  MATCH_RESCHEDULED: 21,
  MATCH_CANCELLED: 22,
  MATCH_REMINDER: 23,
  RESULT_DECLARED: 24,
  RESULT_REOPENED: 25,
  CARD_NOTICE: 26,
  TOURNAMENT_CANCELLED: 27,
  // Awards
  AWARD_WON: 40,
});

// Optional email groups a user can switch off in Account settings (users.<column>)
const EMAIL_GROUP = Object.freeze({
  MATCHES: "emailMatchUpdates",
  TEAMS: "emailTeamUpdates",
  AWARDS: "emailAwardUpdates",
});

// Which notifications also send an email, and under which switch.
// Invites and request decisions already send their own (always-on) emails, so they're not here.
const EMAIL_GROUP_BY_TYPE = Object.freeze({
  [NOTIFICATION_TYPE.TEAM_REQUEST_RECEIVED]: EMAIL_GROUP.TEAMS,
  [NOTIFICATION_TYPE.FIXTURES_PUBLISHED]: EMAIL_GROUP.MATCHES,
  [NOTIFICATION_TYPE.MATCH_RESCHEDULED]: EMAIL_GROUP.MATCHES,
  [NOTIFICATION_TYPE.MATCH_CANCELLED]: EMAIL_GROUP.MATCHES,
  [NOTIFICATION_TYPE.TOURNAMENT_CANCELLED]: EMAIL_GROUP.MATCHES,
  [NOTIFICATION_TYPE.AWARD_WON]: EMAIL_GROUP.AWARDS,
});

const NOTIFICATION_RULES = Object.freeze({
  PAGE_SIZE_DEFAULT: 20,
  PAGE_SIZE_MAX: 50,
  REMINDER_MINUTES_BEFORE: 60,
  KEEP_DAYS: 90,
});

// Socket.IO
const SOCKET_EVENT = Object.freeze({ NOTIFICATION: "notification" });
const userRoom = (userUuid) => `user:${userUuid}`;

module.exports = {
  NOTIFICATION_TYPE,
  EMAIL_GROUP,
  EMAIL_GROUP_BY_TYPE,
  NOTIFICATION_RULES,
  SOCKET_EVENT,
  userRoom,
};
