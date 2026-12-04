const { Op } = require("sequelize");
const { TrustedDevice } = require("../models");

const createTrustedDevice = (data, { transaction } = {}) =>
  TrustedDevice.create(data, { transaction });

const findActiveTrustedDevice = (userId, tokenHash) =>
  TrustedDevice.findOne({
    where: { userId, tokenHash, expiresAt: { [Op.gt]: new Date() } },
  });

const touchTrustedDevice = (device) => device.update({ lastUsedAt: new Date() });

const deleteUserTrustedDevices = (userId, { transaction } = {}) =>
  TrustedDevice.destroy({ where: { userId }, transaction });

const deleteExpiredTrustedDevices = (before) =>
  TrustedDevice.destroy({ where: { expiresAt: { [Op.lt]: before } } });

module.exports = {
  createTrustedDevice,
  findActiveTrustedDevice,
  touchTrustedDevice,
  deleteUserTrustedDevices,
  deleteExpiredTrustedDevices,
};
