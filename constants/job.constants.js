const QUEUE = Object.freeze({
  EMAIL: "email",
  NOTIFY: "notify",
  MAINTENANCE: "maintenance",
});

const JOB = Object.freeze({
  SEND_EMAIL: "send-email",
  NOTIFY: "notify",
  MATCH_REMINDER: "match-reminder",
  MATCH_EVENT: "match-event",
  TOURNAMENT_EVENT: "tournament-event",
  PUBLISH_LIVE: "publish-live",
  CLEANUP: "cleanup",
  FLUSH_CMS_STATS: "flush-cms-stats",
});

const DAY_SECONDS = 24 * 60 * 60;

// Failed emails retry 5 times (30 s, 1 min, 2 min, 4 min, 8 min); failures are kept a week for checking
const QUEUE_DEFAULTS = Object.freeze({
  [QUEUE.EMAIL]: {
    attempts: 5,
    backoff: { type: "exponential", delay: 30000 },
    removeOnComplete: { age: DAY_SECONDS, count: 1000 },
    removeOnFail: { age: 7 * DAY_SECONDS },
  },
  [QUEUE.NOTIFY]: {
    attempts: 3,
    backoff: { type: "exponential", delay: 10000 },
    removeOnComplete: { age: DAY_SECONDS, count: 1000 },
    removeOnFail: { age: 7 * DAY_SECONDS },
  },
  [QUEUE.MAINTENANCE]: {
    attempts: 2,
    backoff: { type: "fixed", delay: 60000 },
    removeOnComplete: { count: 30 },
    removeOnFail: { count: 30 },
  },
});

// Nightly cleanup at 03:30 India time (quiet hours)
const CLEANUP_SCHEDULE = Object.freeze({
  ID: "nightly-cleanup",
  PATTERN: "30 3 * * *",
  TIMEZONE: "Asia/Kolkata",
});

// How long finished data is kept (days)
const RETENTION_DAYS = Object.freeze({
  SESSIONS: 30,
  OTPS: 7,
  INVITES: 90,
  NOTIFICATIONS: 90,
  // Expired "remember this device" entries
  TRUSTED_DEVICES: 0,
  AUDIT_LOGS: 730,
});

// Lower number = picked first (BullMQ priority)
const EMAIL_PRIORITY = Object.freeze({ SECURITY: 1, NORMAL: 5 });

module.exports = {
  QUEUE,
  JOB,
  QUEUE_DEFAULTS,
  EMAIL_PRIORITY,
  CLEANUP_SCHEDULE,
  RETENTION_DAYS,
};
