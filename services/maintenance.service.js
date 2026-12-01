// Nightly cleanup of data that only grows: finished sessions, OTP codes, invites, old notifications.
// Match logs and payments are kept (audit trail).
const logger = require("../config/logger");
const refreshTokenRepository = require("../repositories/refreshToken.repository");
const otpRepository = require("../repositories/otp.repository");
const inviteRepository = require("../repositories/invite.repository");
const notificationRepository = require("../repositories/notification.repository");
const { registerHandler, scheduleDaily } = require("../jobs/queue");
const { CLEANUP_SCHEDULE, JOB, QUEUE, RETENTION_DAYS } = require("../constants/job.constants");

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days, now) => new Date(now.getTime() - days * DAY_MS);

const runCleanup = async ({ now = new Date() } = {}) => {
  const [sessions, otps, invites, notifications] = await Promise.all([
    refreshTokenRepository.deleteStaleRefreshTokens(daysAgo(RETENTION_DAYS.SESSIONS, now)),
    otpRepository.deleteOtpsCreatedBefore(daysAgo(RETENTION_DAYS.OTPS, now)),
    inviteRepository.deleteFinishedInvites(daysAgo(RETENTION_DAYS.INVITES, now)),
    notificationRepository.deleteOlderThan(daysAgo(RETENTION_DAYS.NOTIFICATIONS, now)),
  ]);
  const removed = { sessions, otps, invites, notifications };
  logger.info({ removed }, "Nightly cleanup finished");
  return removed;
};

registerHandler(QUEUE.MAINTENANCE, JOB.CLEANUP, () => runCleanup());

const scheduleCleanup = () =>
  scheduleDaily(QUEUE.MAINTENANCE, JOB.CLEANUP, {
    id: CLEANUP_SCHEDULE.ID,
    pattern: CLEANUP_SCHEDULE.PATTERN,
    timezone: CLEANUP_SCHEDULE.TIMEZONE,
  });

module.exports = { runCleanup, scheduleCleanup };
