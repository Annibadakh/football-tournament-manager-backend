// Ad impressions and clicks: counted in Redis (shared by every server) or in this process
// without it, and written to cms_daily_stats every few minutes. Counts only, no personal data.
const logger = require("../config/logger");
const { getSharedRedis } = require("../config/redis");
const cmsRepository = require("../repositories/cms.repository");
const { registerHandler, scheduleEvery } = require("../jobs/queue");
const { todayInAppTimezone } = require("../utils/date");
const { QUEUE, JOB } = require("../constants/job.constants");
const { CMS_RULES } = require("../constants/cms.constants");

const KEY_PREFIX = "cms:counts:";
const memory = new Map();

const fieldOf = (itemId, kind) => `${itemId}:${kind}`;

const count = async (itemIds, kind) => {
  if (!itemIds.length) return;
  const key = KEY_PREFIX + todayInAppTimezone();
  const redis = getSharedRedis();
  if (redis) {
    try {
      const pipeline = redis.pipeline();
      itemIds.forEach((id) => pipeline.hincrby(key, fieldOf(id, kind), 1));
      pipeline.expire(key, 3 * 24 * 60 * 60);
      await pipeline.exec();
      return;
    } catch (err) {
      logger.warn({ err }, "Ad counter unavailable");
      return;
    }
  }
  const day = memory.get(key) ?? new Map();
  itemIds.forEach((id) => day.set(fieldOf(id, kind), (day.get(fieldOf(id, kind)) ?? 0) + 1));
  memory.set(key, day);
};

const countImpressions = (itemIds) => count(itemIds, "i");
const countClick = (itemId) => count([itemId], "c");

const toRows = (day, fields) => {
  const byItem = new Map();
  Object.entries(fields).forEach(([field, value]) => {
    const [itemId, kind] = field.split(":");
    const row = byItem.get(itemId) ?? { itemId: Number(itemId), day, impressions: 0, clicks: 0 };
    row[kind === "c" ? "clicks" : "impressions"] += Number(value);
    byItem.set(itemId, row);
  });
  return [...byItem.values()];
};

// Takes each day's counters atomically (rename, then read), so nothing is counted twice or lost
const takeCounts = async () => {
  const redis = getSharedRedis();
  if (!redis) {
    const taken = [...memory.entries()].map(([key, fields]) => [key, Object.fromEntries(fields)]);
    memory.clear();
    return taken;
  }
  const taken = [];
  const keys = await redis.keys(`${KEY_PREFIX}*`);
  for (const key of keys) {
    const temp = `${key}:flush:${Date.now()}`;
    const renamed = await redis.renamenx(key, temp).catch(() => 0);
    if (!renamed) continue;
    taken.push([key, await redis.hgetall(temp)]);
    await redis.del(temp);
  }
  return taken;
};

const flushCounts = async () => {
  const taken = await takeCounts();
  const rows = taken.flatMap(([key, fields]) => toRows(key.slice(KEY_PREFIX.length), fields));
  await cmsRepository.addDailyStats(rows);
  return rows.length;
};

registerHandler(QUEUE.MAINTENANCE, JOB.FLUSH_CMS_STATS, flushCounts);

const scheduleCmsStatsFlush = () =>
  scheduleEvery(QUEUE.MAINTENANCE, JOB.FLUSH_CMS_STATS, {
    id: "cms-stats-flush",
    everyMs: CMS_RULES.FLUSH_EVERY_MS,
  });

module.exports = { countImpressions, countClick, flushCounts, scheduleCmsStatsFlush, toRows };
