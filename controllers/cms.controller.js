const cmsService = require("../services/cms.service");
const feedService = require("../services/feed.service");
const { sendSuccess } = require("../utils/apiResponse");
const { HTTP_STATUS } = require("../constants/common.constants");

const getHome = async (req, res) =>
  sendSuccess(res, { data: await feedService.getHome(req.validated.query) });

const listCities = async (req, res) =>
  sendSuccess(res, { data: await feedService.listCities(req.validated.query) });

const recordImpressions = async (req, res) => {
  await cmsService.recordImpressions(req.validated.body.ids);
  return res.status(HTTP_STATUS.NO_CONTENT).end();
};

// Counts the click, then redirects (works without JavaScript; external links open in a new tab)
const recordClick = async (req, res) =>
  res.redirect(302, await cmsService.recordClick(req.validated.params.itemId));

const listItems = async (req, res) => {
  const { items, meta } = await cmsService.listItems(req.validated.query);
  return sendSuccess(res, { data: items, meta, message: "Home content fetched" });
};

const getItem = async (req, res) =>
  sendSuccess(res, { data: await cmsService.getItem(req.validated.params.itemId) });

const createItem = async (req, res) =>
  sendSuccess(res, {
    data: await cmsService.createItem(req.user, req.validated.body),
    message: "Item created",
    status: HTTP_STATUS.CREATED,
  });

const updateItem = async (req, res) =>
  sendSuccess(res, {
    data: await cmsService.updateItem(req.user, req.validated.params.itemId, req.validated.body),
    message: "Item saved",
  });

const deleteItem = async (req, res) => {
  await cmsService.deleteItem(req.user, req.validated.params.itemId);
  return sendSuccess(res, { message: "Item deleted" });
};

const getItemStats = async (req, res) =>
  sendSuccess(res, { data: await cmsService.getItemStats(req.validated.params.itemId) });

module.exports = {
  getHome,
  listCities,
  recordImpressions,
  recordClick,
  listItems,
  getItem,
  createItem,
  updateItem,
  deleteItem,
  getItemStats,
};
