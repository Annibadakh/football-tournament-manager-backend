const express = require("express");
const notificationController = require("../controllers/notification.controller");
const schemas = require("../validations/notification.schema");
const { authenticate } = require("../middlewares/auth.middleware");
const { validate } = require("../middlewares/validate.middleware");

// The signed-in user's own notifications (unverified accounts can read theirs too)
const router = express.Router();
router.use(authenticate);

router.get(
  "/",
  validate({ query: schemas.listNotificationsQuerySchema }),
  notificationController.listNotifications,
);
router.get("/unread-count", notificationController.getUnreadCount);
router.post("/read-all", notificationController.markAllRead);
router.patch(
  "/:notificationId/read",
  validate({ params: schemas.notificationParamSchema }),
  notificationController.markRead,
);

module.exports = router;
