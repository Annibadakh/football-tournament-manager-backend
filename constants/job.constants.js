const QUEUE = Object.freeze({
  EMAIL: "email",
  NOTIFY: "notify",
});

const JOB = Object.freeze({
  SEND_EMAIL: "send-email",
  NOTIFY: "notify",
  MATCH_REMINDER: "match-reminder",
  MATCH_EVENT: "match-event",
  TOURNAMENT_EVENT: "tournament-event",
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
});

// Lower number = picked first (BullMQ priority)
const EMAIL_PRIORITY = Object.freeze({ SECURITY: 1, NORMAL: 5 });

module.exports = { QUEUE, JOB, QUEUE_DEFAULTS, EMAIL_PRIORITY };
