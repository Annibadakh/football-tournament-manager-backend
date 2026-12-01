// Small JSON cache: Redis when REDIS_URL is set (shared by every server), otherwise an
// in-process map (local dev, tests). A cache failure never fails a request: it just loads fresh.
const logger = require("../config/logger");
const { getSharedRedis } = require("../config/redis");
const { CACHE_PREFIX } = require("../constants/cache.constants");

const MEMORY_MAX_KEYS = 5000;
const memory = new Map();

const memoryGet = (key) => {
  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return entry.value;
};

const memorySet = (key, value, ttlSeconds) => {
  if (memory.size >= MEMORY_MAX_KEYS) memory.delete(memory.keys().next().value);
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
};

const withRedis = async (action, fallback) => {
  const redis = getSharedRedis();
  if (!redis) return fallback();
  try {
    return await action(redis);
  } catch (err) {
    logger.warn({ err }, "Cache unavailable");
    return undefined;
  }
};

// Values are stored as JSON text, so a cached object can't be changed by a caller
const get = async (key) => {
  const text = await withRedis(
    (redis) => redis.get(CACHE_PREFIX + key),
    () => memoryGet(CACHE_PREFIX + key),
  );
  return text ? JSON.parse(text) : null;
};

const set = (key, value, ttlSeconds) =>
  withRedis(
    (redis) => redis.set(CACHE_PREFIX + key, JSON.stringify(value), "EX", ttlSeconds),
    () => memorySet(CACHE_PREFIX + key, JSON.stringify(value), ttlSeconds),
  );

const del = (...keys) =>
  keys.length
    ? withRedis(
        (redis) => redis.del(...keys.map((key) => CACHE_PREFIX + key)),
        () => keys.forEach((key) => memory.delete(CACHE_PREFIX + key)),
      )
    : undefined;

// Counter (used for per-tournament cache versions); counters don't expire
const incr = (key) =>
  withRedis(
    (redis) => redis.incr(CACHE_PREFIX + key),
    () => {
      const next = Number(memoryGet(CACHE_PREFIX + key) ?? 0) + 1;
      memory.set(CACHE_PREFIX + key, { value: String(next), expiresAt: Infinity });
      return next;
    },
  );

const getNumber = async (key) =>
  Number(
    (await withRedis(
      (redis) => redis.get(CACHE_PREFIX + key),
      () => memoryGet(CACHE_PREFIX + key),
    )) ?? 0,
  );

// Read-through: cached value, or load + store it
const remember = async (key, ttlSeconds, load) => {
  const cached = await get(key);
  if (cached !== null) return cached;
  const value = await load();
  if (value !== undefined && value !== null) await set(key, value, ttlSeconds);
  return value;
};

// ---------- per-tournament caches ----------
// Every write that touches a tournament bumps its version (see cacheInvalidation.service),
// which makes all of its cached reads stale at once without listing them.

const tournamentVersionKey = (tournamentId) => `tv:${tournamentId}`;

const bumpTournament = (tournamentId) => incr(tournamentVersionKey(tournamentId));

const rememberForTournament = async (tournamentId, name, ttlSeconds, load) => {
  const version = await getNumber(tournamentVersionKey(tournamentId));
  return remember(`t:${tournamentId}:${version}:${name}`, ttlSeconds, load);
};

const clearMemory = () => memory.clear();

module.exports = {
  get,
  set,
  del,
  incr,
  remember,
  bumpTournament,
  rememberForTournament,
  clearMemory,
};
