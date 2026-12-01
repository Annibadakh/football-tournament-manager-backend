const express = require("express");
const cmsController = require("../controllers/cms.controller");
const schemas = require("../validations/cms.schema");
const { ACCOUNT_ROLE } = require("../constants/user.constants");
const { authenticate, authorize, requireVerified } = require("../middlewares/auth.middleware");
const { validate } = require("../middlewares/validate.middleware");

const router = express.Router();
const item = { params: schemas.itemParamSchema };
const admins = [
  authenticate,
  requireVerified,
  authorize(ACCOUNT_ROLE.SUPERADMIN, ACCOUNT_ROLE.ADMIN),
];

// Public: ad reporting (no personal data)
router.post(
  "/impressions",
  validate({ body: schemas.impressionsSchema }),
  cmsController.recordImpressions,
);

// Admins: home page content
router.get(
  "/items",
  ...admins,
  validate({ query: schemas.listItemsQuerySchema }),
  cmsController.listItems,
);
router.post(
  "/items",
  ...admins,
  validate({ body: schemas.createItemSchema }),
  cmsController.createItem,
);
router.get("/items/:itemId", ...admins, validate(item), cmsController.getItem);
router.patch(
  "/items/:itemId",
  ...admins,
  validate({ ...item, body: schemas.updateItemSchema }),
  cmsController.updateItem,
);
router.delete("/items/:itemId", ...admins, validate(item), cmsController.deleteItem);
router.get("/items/:itemId/stats", ...admins, validate(item), cmsController.getItemStats);

// Public: click through (after the static /items routes so "items" is never taken as an id)
router.get("/:itemId/click", validate(item), cmsController.recordClick);

module.exports = router;
