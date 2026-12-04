const express = require("express");
const meController = require("../controllers/me.controller");
const notificationController = require("../controllers/notification.controller");
const { notificationSettingsSchema } = require("../validations/notification.schema");
const tournamentController = require("../controllers/tournament.controller");
const teamController = require("../controllers/team.controller");
const matchController = require("../controllers/match.controller");
const streamController = require("../controllers/stream.controller");
const teamSchemas = require("../validations/team.schema");
const { listTournamentsQuerySchema } = require("../validations/tournament.schema");
const { ACCOUNT_ROLE } = require("../constants/user.constants");
const { authenticate, authorize, requireVerified } = require("../middlewares/auth.middleware");
const { validate } = require("../middlewares/validate.middleware");
const schemas = require("../validations/user.schema");
const accountController = require("../controllers/account.controller");
const accountSchemas = require("../validations/account.schema");

const router = express.Router();

// Reading /me is allowed before verification so the app knows to show the verify screen
router.use(authenticate);
router.get("/", meController.getMe);
router.patch(
  "/",
  requireVerified,
  validate({ body: schemas.updateProfileSchema }),
  meController.updateMe,
);
router.put(
  "/positions",
  requireVerified,
  validate({ body: schemas.replacePositionsSchema }),
  meController.replaceMyPositions,
);
router.patch(
  "/password",
  validate({ body: schemas.changePasswordSchema }),
  meController.changeMyPassword,
);

// Consent to the current privacy policy + terms (asked again when they change)
router.put(
  "/terms-acceptance",
  validate({ body: accountSchemas.acceptTermsSchema }),
  accountController.acceptTerms,
);

// Account deletion: the member asks, an admin decides
router.get("/deletion-request", accountController.getMyDeletionRequest);
router.post(
  "/deletion-request",
  validate({ body: accountSchemas.createDeletionRequestSchema }),
  accountController.createMyDeletionRequest,
);
router.delete("/deletion-request", accountController.cancelMyDeletionRequest);

// Optional email groups (security and invite emails are always sent)
router.get("/notification-settings", notificationController.getSettings);
router.patch(
  "/notification-settings",
  validate({ body: notificationSettingsSchema }),
  notificationController.updateSettings,
);

// Tournaments I manage: organizers get their own, admins get all
router.get(
  "/tournaments",
  requireVerified,
  authorize(ACCOUNT_ROLE.SUPERADMIN, ACCOUNT_ROLE.ADMIN, ACCOUNT_ROLE.ORGANIZER),
  validate({ query: listTournamentsQuerySchema }),
  tournamentController.listManagedTournaments,
);

router.get("/teams", requireVerified, teamController.listMyTeams);
// Matches the user can score (as a scorer or the organizer)
router.get("/scoring", requireVerified, matchController.listMyScoringMatches);
// Tournaments the user streams for (media operator)
router.get("/streaming", requireVerified, streamController.listMyStreamingTournaments);
router.get("/invitations", requireVerified, teamController.listMyInvitations);
router.post(
  "/invitations/:inviteId/response",
  requireVerified,
  validate({
    params: teamSchemas.invitationParamSchema,
    body: teamSchemas.invitationResponseSchema,
  }),
  teamController.respondToInvitation,
);

module.exports = router;
