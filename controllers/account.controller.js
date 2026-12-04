const accountDeletionService = require("../services/accountDeletion.service");
const auditService = require("../services/audit.service");
const userService = require("../services/user.service");
const { sendSuccess } = require("../utils/apiResponse");
const { HTTP_STATUS } = require("../constants/common.constants");

// ---------- my account ----------

const getMyDeletionRequest = async (req, res) =>
  sendSuccess(res, { data: await accountDeletionService.getMyDeletionRequest(req.user) });

const createMyDeletionRequest = async (req, res) => {
  const request = await accountDeletionService.createMyDeletionRequest(
    req.user,
    req.validated.body,
  );
  return sendSuccess(res, {
    data: request,
    message: "Request sent. An admin will review it and email you.",
    status: HTTP_STATUS.CREATED,
  });
};

const cancelMyDeletionRequest = async (req, res) => {
  const request = await accountDeletionService.cancelMyDeletionRequest(req.user);
  return sendSuccess(res, { data: request, message: "Deletion request cancelled" });
};

const acceptTerms = async (req, res) => {
  const profile = await userService.acceptLatestTerms(req.user);
  return sendSuccess(res, { data: profile, message: "Thanks, you're all set" });
};

// ---------- admin ----------

const listDeletionRequests = async (req, res) => {
  const { items, meta } = await accountDeletionService.listDeletionRequests(req.validated.query);
  return sendSuccess(res, { data: items, meta });
};

const decideDeletionRequest = async (req, res) => {
  const { decision } = req.validated.body;
  const request = await accountDeletionService.decideDeletionRequest(
    req.user,
    req.validated.params.requestId,
    req.validated.body,
  );
  return sendSuccess(res, {
    data: request,
    message:
      decision === accountDeletionService.DECISION.APPROVE
        ? "Account deleted and the person was emailed"
        : "Request rejected and the person was emailed",
  });
};

const listAuditLogs = async (req, res) => {
  const { items, meta } = await auditService.listAuditLogs(req.validated.query);
  return sendSuccess(res, { data: items, meta });
};

module.exports = {
  getMyDeletionRequest,
  createMyDeletionRequest,
  cancelMyDeletionRequest,
  acceptTerms,
  listDeletionRequests,
  decideDeletionRequest,
  listAuditLogs,
};
