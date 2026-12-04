const logger = require("../config/logger");
const { reportError } = require("../config/sentry");
const auditRepository = require("../repositories/audit.repository");
const userRepository = require("../repositories/user.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const { getRequestStore } = require("../utils/requestStore");
const { buildPaginationMeta } = require("../utils/pagination");
const { AUDIT_RULES } = require("../constants/audit.constants");

const buildEntry = ({ actor, action, entityType, entityUuid, tournamentId, summary, details }) => {
  const { requestId, ipAddress } = getRequestStore();
  return {
    actorUserId: actor?.id ?? null,
    action,
    entityType,
    entityUuid: entityUuid ?? null,
    tournamentId: tournamentId ?? null,
    summary: summary.slice(0, AUDIT_RULES.SUMMARY_MAX),
    details: details ?? null,
    requestId: requestId ?? null,
    ipAddress: ipAddress ?? null,
  };
};

/**
 * Records an admin/organizer action. Inside a transaction it is part of the change (both or
 * neither). Without one the action has already happened, so a failed write is reported, not thrown.
 */
const recordAction = async (entry, { transaction } = {}) => {
  if (transaction) {
    await auditRepository.createAuditLog(buildEntry(entry), { transaction });
    return;
  }
  try {
    await auditRepository.createAuditLog(buildEntry(entry));
  } catch (err) {
    logger.error({ err, action: entry.action }, "Could not write audit log");
    reportError(err);
  }
};

const presentAuditLog = (log) => ({
  id: String(log.id),
  action: log.action,
  entityType: log.entityType,
  entityId: log.entityUuid,
  summary: log.summary,
  details: log.details,
  ipAddress: log.ipAddress,
  actor: log.actor
    ? { id: log.actor.uuid, fullName: log.actor.fullName, accountRole: log.actor.accountRole }
    : null,
  tournament: log.tournament
    ? { id: log.tournament.uuid, name: log.tournament.name, slug: log.tournament.slug }
    : null,
  createdAt: log.createdAt,
});

const resolveFilterIds = async ({ actorId, tournamentId }) => {
  const [actor, tournament] = await Promise.all([
    actorId ? userRepository.findUserByUuid(actorId) : null,
    tournamentId
      ? tournamentRepository.findTournamentByUuidOrSlug(tournamentId, { withDetails: false })
      : null,
  ]);
  return {
    // An unknown id must match nothing, not everything
    actorUserId: actorId ? (actor?.id ?? -1) : undefined,
    tournamentId: tournamentId ? (tournament?.id ?? -1) : undefined,
  };
};

const listAuditLogs = async ({ page, pageSize, action, actorId, tournamentId, from, to }) => {
  const ids = await resolveFilterIds({ actorId, tournamentId });
  const { rows, count } = await auditRepository.findAuditLogsPage({
    ...ids,
    action,
    from,
    to,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return {
    items: rows.map(presentAuditLog),
    meta: buildPaginationMeta({ page, pageSize, total: count }),
  };
};

module.exports = { recordAction, listAuditLogs };
