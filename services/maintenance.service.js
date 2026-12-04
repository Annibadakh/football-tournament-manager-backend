// Nightly cleanup of data that only grows: finished sessions, OTP codes, invites, old notifications,
// expired remembered devices and audit entries past their retention period (see docs: retention).
// Match logs (part of results) and payments/receipts (8 years, accounting records) are kept.
const logger = require("../config/logger");
const refreshTokenRepository = require("../repositories/refreshToken.repository");
const otpRepository = require("../repositories/otp.repository");
const inviteRepository = require("../repositories/invite.repository");
const notificationRepository = require("../repositories/notification.repository");
const trustedDeviceRepository = require("../repositories/trustedDevice.repository");
const auditRepository = require("../repositories/audit.repository");
const { registerHandler, scheduleDaily } = require("../jobs/queue");
const { CLEANUP_SCHEDULE, JOB, QUEUE, RETENTION_DAYS } = require("../constants/job.constants");

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days, now) => new Date(now.getTime() - days * DAY_MS);

const runCleanup = async ({ now = new Date() } = {}) => {
  const [sessions, otps, invites, notifications, trustedDevices, auditLogs] = await Promise.all([
    refreshTokenRepository.deleteStaleRefreshTokens(daysAgo(RETENTION_DAYS.SESSIONS, now)),
    otpRepository.deleteOtpsCreatedBefore(daysAgo(RETENTION_DAYS.OTPS, now)),
    inviteRepository.deleteFinishedInvites(daysAgo(RETENTION_DAYS.INVITES, now)),
    notificationRepository.deleteOlderThan(daysAgo(RETENTION_DAYS.NOTIFICATIONS, now)),
    trustedDeviceRepository.deleteExpiredTrustedDevices(
      daysAgo(RETENTION_DAYS.TRUSTED_DEVICES, now),
    ),
    auditRepository.deleteAuditLogsBefore(daysAgo(RETENTION_DAYS.AUDIT_LOGS, now)),
  ]);
  const removed = { sessions, otps, invites, notifications, trustedDevices, auditLogs };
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
