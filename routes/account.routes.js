const express = require("express");
const accountController = require("../controllers/account.controller");
const { authenticate, authorize, requireVerified } = require("../middlewares/auth.middleware");
const { validate } = require("../middlewares/validate.middleware");
const schemas = require("../validations/account.schema");
const { ACCOUNT_ROLE } = require("../constants/user.constants");

// Deletion requests (admins) and the audit log (superadmin)
const deletionRequestRouter = express.Router();
deletionRequestRouter.use(
  authenticate,
  requireVerified,
  authorize(ACCOUNT_ROLE.SUPERADMIN, ACCOUNT_ROLE.ADMIN),
);
deletionRequestRouter.get(
  "/",
  validate({ query: schemas.listDeletionRequestsQuerySchema }),
  accountController.listDeletionRequests,
);
deletionRequestRouter.patch(
  "/:requestId",
  validate({
    params: schemas.deletionRequestParamSchema,
    body: schemas.decideDeletionRequestSchema,
  }),
  accountController.decideDeletionRequest,
);

const auditLogRouter = express.Router();
auditLogRouter.get(
  "/",
  authenticate,
  requireVerified,
  authorize(ACCOUNT_ROLE.SUPERADMIN),
  validate({ query: schemas.listAuditLogsQuerySchema }),
  accountController.listAuditLogs,
);

module.exports = { deletionRequestRouter, auditLogRouter };
