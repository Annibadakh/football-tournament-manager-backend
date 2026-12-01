const notificationService = require("../services/notification.service");
const { sendSuccess } = require("../utils/apiResponse");

const listNotifications = async (req, res) => {
  const { items, meta } = await notificationService.listNotifications(
    req.user,
    req.validated.query,
  );
  return sendSuccess(res, { data: items, meta, message: "Notifications fetched" });
};

const getUnreadCount = async (req, res) =>
  sendSuccess(res, { data: await notificationService.getUnreadCount(req.user) });

const markRead = async (req, res) =>
  sendSuccess(res, {
    data: await notificationService.markNotificationRead(
      req.user,
      req.validated.params.notificationId,
    ),
    message: "Marked as read",
  });

const markAllRead = async (req, res) =>
  sendSuccess(res, {
    data: await notificationService.markAllNotificationsRead(req.user),
    message: "All notifications marked as read",
  });

const getSettings = async (req, res) =>
  sendSuccess(res, { data: notificationService.getSettings(req.user) });

const updateSettings = async (req, res) =>
  sendSuccess(res, {
    data: await notificationService.updateSettings(req.user, req.validated.body),
    message: "Email preferences saved",
  });

module.exports = {
  listNotifications,
  getUnreadCount,
  markRead,
  markAllRead,
  getSettings,
  updateSettings,
};
