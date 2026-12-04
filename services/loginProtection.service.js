const config = require("../config/env");
const { sequelize } = require("../models");
const userRepository = require("../repositories/user.repository");
const emailService = require("./email.service");
const emailTemplates = require("../utils/emailTemplates");
const ApiError = require("../utils/ApiError");
const { LOGIN_LOCK } = require("../constants/auth.constants");
const { ERROR_CODES, HTTP_STATUS } = require("../constants/common.constants");

const MINUTE_MS = 60 * 1000;

const isLocked = (user, now = new Date()) => Boolean(user.lockedUntil && user.lockedUntil > now);

const lockedError = (user) => {
  const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / MINUTE_MS));
  return new ApiError(
    HTTP_STATUS.LOCKED,
    ERROR_CODES.ACCOUNT_LOCKED,
    `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"} or reset your password.`,
  );
};

// Checked before the password, so a correct password can't be used to probe a locked account
const assertNotLocked = (user) => {
  if (user && isLocked(user)) throw lockedError(user);
};

/**
 * Counts a wrong password inside a sliding window. On the limit the account is locked and the
 * owner is told by email. Returns true when this failure locked the account.
 */
const recordFailedLogin = async (user) => {
  const now = new Date();
  const lockedNow = await sequelize.transaction(async (transaction) => {
    const fresh = await userRepository.findUserByIdForUpdate(user.id, { transaction });
    const windowStart = new Date(now.getTime() - LOGIN_LOCK.WINDOW_MINUTES * MINUTE_MS);
    const isInWindow = fresh.failedLoginFirstAt && fresh.failedLoginFirstAt > windowStart;
    const count = isInWindow ? fresh.failedLoginCount + 1 : 1;

    if (count >= LOGIN_LOCK.MAX_FAILURES) {
      await userRepository.updateUser(
        fresh,
        {
          failedLoginCount: 0,
          failedLoginFirstAt: null,
          lockedUntil: new Date(now.getTime() + LOGIN_LOCK.LOCK_MINUTES * MINUTE_MS),
        },
        { transaction },
      );
      return true;
    }
    await userRepository.updateUser(
      fresh,
      { failedLoginCount: count, failedLoginFirstAt: isInWindow ? fresh.failedLoginFirstAt : now },
      { transaction },
    );
    return false;
  });

  if (lockedNow) {
    await emailService.queueEmail(
      {
        to: user.email,
        ...emailTemplates.accountLocked({
          fullName: user.fullName,
          lockMinutes: LOGIN_LOCK.LOCK_MINUTES,
          resetUrl: `${config.appUrl}/forgot-password`,
        }),
      },
      { isSecurity: true },
    );
  }
  return lockedNow;
};

// After a successful sign-in or a password reset
const clearFailedLogins = async (user, { transaction } = {}) => {
  if (!user.failedLoginCount && !user.failedLoginFirstAt && !user.lockedUntil) return;
  await userRepository.updateUser(
    user,
    { failedLoginCount: 0, failedLoginFirstAt: null, lockedUntil: null },
    { transaction },
  );
};

module.exports = { isLocked, assertNotLocked, recordFailedLogin, clearFailedLogins };
