const { Op } = require("sequelize");
const { AuthOtp } = require("../models");

const findLatestOtp = (userId, purpose, { transaction } = {}) =>
  AuthOtp.findOne({ where: { userId, purpose }, order: [["createdAt", "DESC"]], transaction });

const createOtp = (data, { transaction } = {}) => AuthOtp.create(data, { transaction });

// A new code makes older unused ones for the same purpose invalid
const consumeOpenOtps = (userId, purpose, { transaction } = {}) =>
  AuthOtp.update(
    { consumedAt: new Date() },
    { where: { userId, purpose, consumedAt: { [Op.is]: null } }, transaction },
  );

const incrementOtpAttempts = (otp, { transaction } = {}) =>
  otp.increment("attempts", { transaction });

const markOtpConsumed = (otp, { transaction } = {}) =>
  otp.update({ consumedAt: new Date() }, { transaction });

// Cleanup: codes created before `before` (all of them are used or expired by then)
const deleteOtpsCreatedBefore = (before) =>
  AuthOtp.destroy({ where: { createdAt: { [Op.lt]: before } } });

module.exports = {
  deleteOtpsCreatedBefore,
  findLatestOtp,
  createOtp,
  consumeOpenOtps,
  incrementOtpAttempts,
  markOtpConsumed,
};
