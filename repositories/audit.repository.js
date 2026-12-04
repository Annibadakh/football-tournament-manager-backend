const { Op } = require("sequelize");
const { AuditLog, User, Tournament } = require("../models");

const createAuditLog = (data, { transaction } = {}) => AuditLog.create(data, { transaction });

const findAuditLogsPage = ({ actorUserId, action, tournamentId, from, to, limit, offset }) => {
  const where = {};
  if (actorUserId) where.actorUserId = actorUserId;
  if (action) where.action = action;
  if (tournamentId) where.tournamentId = tournamentId;
  if (from || to) {
    where.createdAt = {
      ...(from && { [Op.gte]: from }),
      ...(to && { [Op.lt]: to }),
    };
  }
  return AuditLog.findAndCountAll({
    where,
    attributes: [
      "id",
      "action",
      "entityType",
      "entityUuid",
      "summary",
      "details",
      "ipAddress",
      "createdAt",
    ],
    include: [
      { model: User, as: "actor", attributes: ["uuid", "fullName", "accountRole"] },
      { model: Tournament, as: "tournament", attributes: ["uuid", "name", "slug"] },
    ],
    order: [["id", "DESC"]],
    limit,
    offset,
  });
};

const deleteAuditLogsBefore = (date) =>
  AuditLog.destroy({ where: { createdAt: { [Op.lt]: date } } });

module.exports = { createAuditLog, findAuditLogsPage, deleteAuditLogsBefore };
