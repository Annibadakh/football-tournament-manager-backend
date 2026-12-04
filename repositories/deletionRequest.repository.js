const {
  AccountDeletionRequest,
  AuthOtp,
  Invite,
  Notification,
  Team,
  Tournament,
  User,
  UserPosition,
} = require("../models");
const { DELETION_REQUEST_STATUS } = require("../constants/user.constants");
const { INVITE_STATUS } = require("../constants/invite.constants");
const { TOURNAMENT_STATUS } = require("../constants/tournament.constants");
const { TEAM_STATUS } = require("../constants/team.constants");

const ACTIVE_TOURNAMENT_STATUSES = [
  TOURNAMENT_STATUS.DRAFT,
  TOURNAMENT_STATUS.REGISTRATION_OPEN,
  TOURNAMENT_STATUS.ONGOING,
];
const ACTIVE_TEAM_STATUSES = [
  TEAM_STATUS.PENDING_APPROVAL,
  TEAM_STATUS.AWAITING_PAYMENT,
  TEAM_STATUS.CONFIRMED,
];

const USER_INCLUDE = {
  model: User,
  as: "user",
  attributes: ["id", "uuid", "fullName", "email", "accountRole", "accountStatus", "createdAt"],
};
const DECIDER_INCLUDE = { model: User, as: "decider", attributes: ["uuid", "fullName"] };

const findPendingRequestForUser = (userId, { transaction } = {}) =>
  AccountDeletionRequest.findOne({
    where: { userId, status: DELETION_REQUEST_STATUS.PENDING },
    transaction,
  });

const findLatestRequestForUser = (userId) =>
  AccountDeletionRequest.findOne({ where: { userId }, order: [["createdAt", "DESC"]] });

const createDeletionRequest = (data, { transaction } = {}) =>
  AccountDeletionRequest.create(data, { transaction });

const updateDeletionRequest = (request, changes, { transaction } = {}) =>
  request.update(changes, { transaction });

// Row lock so two admins can't decide the same request at once
const findRequestByUuidForUpdate = (uuid, { transaction }) =>
  AccountDeletionRequest.findOne({
    where: { uuid },
    include: [USER_INCLUDE],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

const findRequestsPage = ({ status, limit, offset }) =>
  AccountDeletionRequest.findAndCountAll({
    where: status ? { status } : {},
    include: [USER_INCLUDE, DECIDER_INCLUDE],
    order: [["createdAt", "DESC"]],
    limit,
    offset,
  });

// ---------- what blocks a deletion ----------

const countActiveOrganizedTournaments = (userId, { transaction } = {}) =>
  Tournament.count({
    where: { organizerId: userId, status: ACTIVE_TOURNAMENT_STATUSES },
    transaction,
  });

const countActiveCaptaincies = (userId, { transaction } = {}) =>
  Team.count({
    where: { captainUserId: userId, status: ACTIVE_TEAM_STATUSES },
    include: [
      {
        model: Tournament,
        as: "tournament",
        attributes: [],
        where: { status: ACTIVE_TOURNAMENT_STATUSES },
      },
    ],
    transaction,
  });

// ---------- erasing personal records (sports records stay) ----------

const deletePersonalRecords = (userId, { transaction }) =>
  Promise.all([
    AuthOtp.destroy({ where: { userId }, transaction }),
    Notification.destroy({ where: { userId }, transaction }),
    UserPosition.destroy({ where: { userId }, transaction }),
    Invite.update(
      { status: INVITE_STATUS.REVOKED },
      { where: { userId, status: INVITE_STATUS.PENDING }, transaction },
    ),
  ]);

module.exports = {
  countActiveOrganizedTournaments,
  countActiveCaptaincies,
  deletePersonalRecords,
  findPendingRequestForUser,
  findLatestRequestForUser,
  createDeletionRequest,
  updateDeletionRequest,
  findRequestByUuidForUpdate,
  findRequestsPage,
};
