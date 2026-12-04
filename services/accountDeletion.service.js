const { sequelize } = require("../models");
const deletionRequestRepository = require("../repositories/deletionRequest.repository");
const userRepository = require("../repositories/user.repository");
const auditService = require("./audit.service");
const emailService = require("./email.service");
const storageService = require("./storage.service");
const tokenService = require("./token.service");
const twoFactorService = require("./twoFactor.service");
const ApiError = require("../utils/ApiError");
const emailTemplates = require("../utils/emailTemplates");
const { buildPaginationMeta } = require("../utils/pagination");
const {
  ACCOUNT_ROLE,
  ACCOUNT_STATUS,
  DELETED_USER,
  DELETION_REQUEST_STATUS,
} = require("../constants/user.constants");
const { AUDIT_ACTION, AUDIT_ENTITY } = require("../constants/audit.constants");

const DECISION = Object.freeze({ APPROVE: "approve", REJECT: "reject" });

const presentRequest = (request) => ({
  id: request.uuid,
  status: request.status,
  reason: request.reason,
  decisionNote: request.decisionNote,
  decidedAt: request.decidedAt,
  createdAt: request.createdAt,
});

const presentRequestForAdmin = (request) => ({
  ...presentRequest(request),
  requester: {
    id: request.user.uuid,
    fullName: request.requesterName,
    email: request.user.accountStatus === ACCOUNT_STATUS.DELETED ? null : request.user.email,
    accountRole: request.user.accountRole,
    accountStatus: request.user.accountStatus,
    memberSince: request.user.createdAt,
  },
  decidedBy: request.decider
    ? { id: request.decider.uuid, fullName: request.decider.fullName }
    : null,
});

// ---------- member side ----------

const getMyDeletionRequest = async (user) => {
  const request = await deletionRequestRepository.findLatestRequestForUser(user.id);
  return request ? presentRequest(request) : null;
};

const createMyDeletionRequest = async (user, { reason }) => {
  if (user.accountRole === ACCOUNT_ROLE.SUPERADMIN)
    throw ApiError.forbidden("The superadmin account can't be deleted from the app");
  const request = await sequelize.transaction(async (transaction) => {
    if (await deletionRequestRepository.findPendingRequestForUser(user.id, { transaction }))
      throw ApiError.conflict("You already have a pending deletion request");
    return deletionRequestRepository.createDeletionRequest(
      { userId: user.id, reason: reason ?? null, requesterName: user.fullName },
      { transaction },
    );
  });
  return presentRequest(request);
};

const cancelMyDeletionRequest = async (user) => {
  const request = await deletionRequestRepository.findPendingRequestForUser(user.id);
  if (!request) throw ApiError.notFound("You have no pending deletion request");
  await deletionRequestRepository.updateDeletionRequest(request, {
    status: DELETION_REQUEST_STATUS.CANCELLED,
    decidedAt: new Date(),
  });
  return presentRequest(request);
};

// ---------- admin side ----------

const listDeletionRequests = async ({ status, page, pageSize }) => {
  const { rows, count } = await deletionRequestRepository.findRequestsPage({
    status,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return {
    items: rows.map(presentRequestForAdmin),
    meta: buildPaginationMeta({ page, pageSize, total: count }),
  };
};

// Tournaments in progress need their organizer and captains reachable
const findBlockingReasons = async (user, { transaction }) => {
  const [organized, captaincies] = await Promise.all([
    deletionRequestRepository.countActiveOrganizedTournaments(user.id, { transaction }),
    deletionRequestRepository.countActiveCaptaincies(user.id, { transaction }),
  ]);
  return [
    organized && `organizes ${organized} active tournament${organized === 1 ? "" : "s"}`,
    captaincies &&
      `captains ${captaincies} team${captaincies === 1 ? "" : "s"} in an active tournament`,
  ].filter(Boolean);
};

/**
 * Removes the personal data but keeps the row, so goals, results and awards still add up.
 * The email is replaced with a unique dead address, freeing the real one for a new sign-up.
 */
const anonymizeUser = async (user, { transaction }) => {
  await userRepository.updateUser(
    user,
    {
      fullName: DELETED_USER.FULL_NAME,
      email: `deleted-${user.uuid}@${DELETED_USER.EMAIL_DOMAIN}`,
      phone: null,
      passwordHash: null,
      dateOfBirth: null,
      gender: null,
      cityPlaceId: null,
      bio: null,
      photoKey: null,
      emailVerifiedAt: null,
      lastLoginAt: null,
      failedLoginCount: 0,
      failedLoginFirstAt: null,
      lockedUntil: null,
      emailMatchUpdates: false,
      emailTeamUpdates: false,
      emailAwardUpdates: false,
      accountStatus: ACCOUNT_STATUS.DELETED,
      anonymizedAt: new Date(),
    },
    { transaction },
  );
  await deletionRequestRepository.deletePersonalRecords(user.id, { transaction });
  await tokenService.revokeAllSessions(user.id, { transaction });
  await twoFactorService.forgetDevices(user.id, { transaction });
};

const assertCanDecide = (actor, request) => {
  if (request.status !== DELETION_REQUEST_STATUS.PENDING)
    throw ApiError.conflict("This request has already been handled");
  // Same rule as other account management: only accounts strictly below your role
  if (actor.id === request.user.id || actor.accountRole >= request.user.accountRole)
    throw ApiError.forbidden("You can't handle this request");
};

const approveRequest = async (actor, request, note, { transaction }) => {
  const user = await userRepository.findUserById(request.user.id, { transaction });
  const blockers = await findBlockingReasons(user, { transaction });
  if (blockers.length) {
    throw ApiError.conflict(
      `Can't delete yet: this person ${blockers.join(" and ")}. Hand these over or wait until they finish.`,
    );
  }
  const before = { email: user.email, fullName: user.fullName, photoKey: user.photoKey };
  await anonymizeUser(user, { transaction });
  await deletionRequestRepository.updateDeletionRequest(
    request,
    {
      status: DELETION_REQUEST_STATUS.COMPLETED,
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionNote: note ?? null,
    },
    { transaction },
  );
  await auditService.recordAction(
    {
      actor,
      action: AUDIT_ACTION.ACCOUNT_DELETED,
      entityType: AUDIT_ENTITY.USER,
      entityUuid: user.uuid,
      summary: `Deleted the account of ${before.fullName} (personal data removed)`,
    },
    { transaction },
  );
  return before;
};

const rejectRequest = async (actor, request, note, { transaction }) => {
  await deletionRequestRepository.updateDeletionRequest(
    request,
    {
      status: DELETION_REQUEST_STATUS.REJECTED,
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionNote: note ?? null,
    },
    { transaction },
  );
  await auditService.recordAction(
    {
      actor,
      action: AUDIT_ACTION.DELETION_REJECTED,
      entityType: AUDIT_ENTITY.USER,
      entityUuid: request.user.uuid,
      summary: `Rejected the deletion request of ${request.requesterName}`,
      details: note ? { note } : null,
    },
    { transaction },
  );
  return { email: request.user.email, fullName: request.requesterName };
};

const decideDeletionRequest = async (actor, requestUuid, { decision, note }) => {
  const { request, contact } = await sequelize.transaction(async (transaction) => {
    const found = await deletionRequestRepository.findRequestByUuidForUpdate(requestUuid, {
      transaction,
    });
    if (!found) throw ApiError.notFound("Deletion request not found");
    assertCanDecide(actor, found);
    const handler = decision === DECISION.APPROVE ? approveRequest : rejectRequest;
    return { request: found, contact: await handler(actor, found, note, { transaction }) };
  });

  // The address is gone from the database now, but the person is still told
  const template =
    decision === DECISION.APPROVE
      ? emailTemplates.accountDeleted({ fullName: contact.fullName })
      : emailTemplates.deletionRequestRejected({ fullName: contact.fullName, note });
  await emailService.queueEmail({ to: contact.email, ...template }, { isSecurity: true });
  if (contact.photoKey) await storageService.deleteObjectQuietly(contact.photoKey);
  return presentRequest(request);
};

module.exports = {
  DECISION,
  getMyDeletionRequest,
  createMyDeletionRequest,
  cancelMyDeletionRequest,
  listDeletionRequests,
  decideDeletionRequest,
};
