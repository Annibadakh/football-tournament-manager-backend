const { Op } = require("sequelize");
const { Notification, Team, TeamMember, TournamentStaff, User } = require("../models");
const { MEMBER_STATUS, STAFF_STATUS } = require("../constants/team.constants");

// email and the email switches are loaded for sending only; presenters never return them
const RECIPIENT_ATTRIBUTES = [
  "id",
  "uuid",
  "fullName",
  "email",
  "accountStatus",
  "emailMatchUpdates",
  "emailTeamUpdates",
  "emailAwardUpdates",
];

// ---------- notifications ----------

const createNotifications = (rows, { transaction } = {}) =>
  Notification.bulkCreate(rows, { transaction });

const findUserNotificationsPage = (userId, { unreadOnly, limit, offset }) =>
  Notification.findAndCountAll({
    where: { userId, ...(unreadOnly && { readAt: null }) },
    order: [["id", "DESC"]],
    limit,
    offset,
  });

const countUnread = (userId) => Notification.count({ where: { userId, readAt: null } });

const findUserNotification = (userId, uuid) => Notification.findOne({ where: { userId, uuid } });

const markRead = (notification) =>
  notification.readAt ? notification : notification.update({ readAt: new Date() });

const markAllRead = (userId) =>
  Notification.update({ readAt: new Date() }, { where: { userId, readAt: null } });

const deleteOlderThan = (date) => Notification.destroy({ where: { createdAt: { [Op.lt]: date } } });

// ---------- recipients ----------

const findRecipients = (userIds) =>
  userIds.length ? User.findAll({ where: { id: userIds }, attributes: RECIPIENT_ATTRIBUTES }) : [];

const findSquadUserIds = async (teamIds) =>
  teamIds.length
    ? (
        await TeamMember.findAll({
          where: { teamId: teamIds, status: MEMBER_STATUS.ACTIVE },
          attributes: ["userId"],
          raw: true,
        })
      ).map((row) => row.userId)
    : [];

const findTeamCaptains = (teamIds) =>
  teamIds.length
    ? Team.findAll({ where: { id: teamIds }, attributes: ["id", "captainUserId"], raw: true })
    : [];

const findTeamIdsByTournament = async (tournamentId, statuses) =>
  (
    await Team.findAll({
      where: { tournamentId, status: statuses },
      attributes: ["id"],
      raw: true,
    })
  ).map((row) => row.id);

const findStaffUserIds = async (tournamentId, staffRoles) =>
  (
    await TournamentStaff.findAll({
      where: {
        tournamentId,
        status: STAFF_STATUS.ACTIVE,
        ...(staffRoles && { staffRole: staffRoles }),
      },
      attributes: ["userId"],
      raw: true,
    })
  ).map((row) => row.userId);

module.exports = {
  createNotifications,
  findUserNotificationsPage,
  countUnread,
  findUserNotification,
  markRead,
  markAllRead,
  deleteOlderThan,
  findRecipients,
  findSquadUserIds,
  findTeamCaptains,
  findTeamIdsByTournament,
  findStaffUserIds,
};
