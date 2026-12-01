const { z } = require("zod");
const { NOTIFICATION_RULES } = require("../constants/notification.constants");

const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(NOTIFICATION_RULES.PAGE_SIZE_MAX)
    .default(NOTIFICATION_RULES.PAGE_SIZE_DEFAULT),
  unreadOnly: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

const notificationParamSchema = z.object({ notificationId: z.uuid() });

const notificationSettingsSchema = z
  .object({
    emailMatchUpdates: z.boolean().optional(),
    emailTeamUpdates: z.boolean().optional(),
    emailAwardUpdates: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: "Nothing to update" });

module.exports = {
  listNotificationsQuerySchema,
  notificationParamSchema,
  notificationSettingsSchema,
};
