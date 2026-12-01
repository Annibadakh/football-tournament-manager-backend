const { Op, fn, col } = require("sequelize");
const { CmsDailyStat, CmsItem, CmsItemTarget, Place, User, sequelize } = require("../models");
const { CMS_STATUS } = require("../constants/cms.constants");

const TARGET_INCLUDE = {
  model: CmsItemTarget,
  as: "targets",
  include: [
    { model: Place, as: "place", attributes: ["id", "uuid", "name", "city", "district", "state"] },
  ],
};

const createItem = (data, { transaction } = {}) => CmsItem.create(data, { transaction });

const updateItem = (item, changes, { transaction } = {}) => item.update(changes, { transaction });

const deleteItem = (item) => item.destroy();

const findItemByUuid = (uuid, { transaction } = {}) =>
  CmsItem.findOne({
    where: { uuid },
    include: [TARGET_INCLUDE, { model: User, as: "creator", attributes: ["uuid", "fullName"] }],
    transaction,
  });

const replaceTargets = async (itemId, targets, { transaction }) => {
  await CmsItemTarget.destroy({ where: { itemId }, transaction });
  if (targets.length)
    await CmsItemTarget.bulkCreate(
      targets.map((target) => ({ ...target, itemId })),
      { transaction },
    );
};

// Admin list status, worked out from on/off and the time window
const statusCondition = (status, now) => {
  const started = { startsAt: { [Op.lte]: now } };
  const notEnded = { [Op.or]: [{ endsAt: null }, { endsAt: { [Op.gt]: now } }] };
  switch (status) {
    case CMS_STATUS.LIVE:
      return { isActive: true, ...started, ...notEnded };
    case CMS_STATUS.SCHEDULED:
      return { isActive: true, startsAt: { [Op.gt]: now }, ...notEnded };
    case CMS_STATUS.EXPIRED:
      return { endsAt: { [Op.lte]: now } };
    case CMS_STATUS.PAUSED:
      return { isActive: false, ...notEnded };
    default:
      return {};
  }
};

const findItemsPage = ({ kind, status, now, limit, offset }) =>
  CmsItem.findAndCountAll({
    where: { ...(kind && { kind }), ...statusCondition(status, now) },
    include: [TARGET_INCLUDE],
    order: [
      ["kind", "ASC"],
      ["sortOrder", "ASC"],
      ["startsAt", "DESC"],
      ["id", "DESC"],
    ],
    limit,
    offset,
    distinct: true,
  });

// Everything that may be on the home page right now (targeting is checked by the service)
const findServingItems = (now) =>
  CmsItem.findAll({
    where: { isActive: true, ...statusCondition(CMS_STATUS.LIVE, now) },
    include: [{ model: CmsItemTarget, as: "targets", attributes: ["scope", "name"] }],
    order: [
      ["sortOrder", "ASC"],
      ["startsAt", "DESC"],
      ["id", "DESC"],
    ],
  });

const findItemIdsByUuids = async (uuids, { kinds } = {}) =>
  uuids.length
    ? await CmsItem.findAll({
        where: { uuid: uuids, ...(kinds && { kind: kinds }) },
        attributes: ["id", "uuid"],
        raw: true,
      })
    : [];

// ---------- stats ----------

// rows: [{ itemId, day, impressions, clicks }] added to the day's totals
const addDailyStats = async (rows) => {
  if (!rows.length) return;
  const now = new Date();
  await sequelize.query(
    `INSERT INTO cms_daily_stats (item_id, day, impressions, clicks, created_at, updated_at)
     VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
     ON DUPLICATE KEY UPDATE impressions = impressions + VALUES(impressions),
       clicks = clicks + VALUES(clicks), updated_at = VALUES(updated_at)`,
    {
      replacements: rows.flatMap((row) => [
        row.itemId,
        row.day,
        row.impressions,
        row.clicks,
        now,
        now,
      ]),
    },
  );
};

const findDailyStats = (itemId, fromDay) =>
  CmsDailyStat.findAll({
    where: { itemId, day: { [Op.gte]: fromDay } },
    attributes: ["day", "impressions", "clicks"],
    order: [["day", "ASC"]],
    raw: true,
  });

const findTotals = async (itemIds) =>
  itemIds.length
    ? CmsDailyStat.findAll({
        where: { itemId: itemIds },
        attributes: [
          "itemId",
          [fn("SUM", col("impressions")), "impressions"],
          [fn("SUM", col("clicks")), "clicks"],
        ],
        group: ["itemId"],
        raw: true,
      })
    : [];

module.exports = {
  createItem,
  updateItem,
  deleteItem,
  findItemByUuid,
  replaceTargets,
  findItemsPage,
  findServingItems,
  findItemIdsByUuids,
  addDailyStats,
  findDailyStats,
  findTotals,
};
