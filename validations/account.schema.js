const { z } = require("zod");
const { paginationQuerySchema, uuidParamSchema } = require("./common.schema");
const {
  DELETION_REQUEST_RULES,
  DELETION_REQUEST_STATUS,
  TERMS_VERSION,
} = require("../constants/user.constants");
const { AUDIT_ACTION } = require("../constants/audit.constants");

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .transform((value) => value || null)
    .optional();

const createDeletionRequestSchema = z.object({
  reason: optionalText(DELETION_REQUEST_RULES.REASON_MAX),
});

const listDeletionRequestsQuerySchema = paginationQuerySchema.extend({
  status: z.coerce.number().pipe(z.enum(DELETION_REQUEST_STATUS)).optional(),
});

const deletionRequestParamSchema = uuidParamSchema("requestId");

const decideDeletionRequestSchema = z.object({
  decision: z.enum(["approve", "reject"], "Choose approve or reject"),
  note: optionalText(DELETION_REQUEST_RULES.NOTE_MAX),
});

// The client confirms the version it showed, so an outdated screen can't accept newer terms
const acceptTermsSchema = z.object({
  version: z.literal(TERMS_VERSION, { error: "Please reload and read the latest terms" }),
});

const dateField = z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`));

const listAuditLogsQuerySchema = paginationQuerySchema.extend({
  action: z.coerce.number().pipe(z.enum(AUDIT_ACTION)).optional(),
  actorId: z.uuid().optional(),
  tournamentId: z.string().trim().min(1).max(120).optional(),
  from: dateField.optional(),
  // Inclusive: "to 2026-12-04" covers that whole day
  to: dateField.transform((date) => new Date(date.getTime() + 24 * 60 * 60 * 1000)).optional(),
});

module.exports = {
  createDeletionRequestSchema,
  listDeletionRequestsQuerySchema,
  deletionRequestParamSchema,
  decideDeletionRequestSchema,
  acceptTermsSchema,
  listAuditLogsQuerySchema,
};
