const config = require("../config/env");
const { getSharedRedis } = require("../config/redis");
const healthRepository = require("../repositories/health.repository");
const ApiError = require("../utils/ApiError");
const { ERROR_CODES, HTTP_STATUS } = require("../constants/common.constants");

const REDIS_PING_TIMEOUT_MS = 2000;

const isDatabaseUp = async () => {
  try {
    await healthRepository.pingDatabase();
    return true;
  } catch {
    return false;
  }
};

// Redis is optional (local dev runs without it); when configured it must answer
const isRedisUp = async () => {
  if (!config.redis.isConfigured) return null;
  try {
    const timeout = new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error("Redis ping timed out")), REDIS_PING_TIMEOUT_MS).unref();
    });
    return (await Promise.race([getSharedRedis().ping(), timeout])) === "PONG";
  } catch {
    return false;
  }
};

/** Liveness: the process answers. Used to restart a stuck container, so it checks nothing else. */
const getLiveness = () => ({ status: "ok", uptimeSeconds: Math.round(process.uptime()) });

/** Readiness: the database (and Redis, when used) answer, so the server can take traffic. */
const getHealthStatus = async () => {
  const [database, redis] = await Promise.all([isDatabaseUp(), isRedisUp()]);
  const down = [!database && "Database", redis === false && "Redis"].filter(Boolean);
  if (down.length) {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      `${down.join(" and ")} not reachable`,
    );
  }
  return {
    status: "ok",
    database: "up",
    redis: redis === null ? "not used" : "up",
    uptimeSeconds: Math.round(process.uptime()),
  };
};

module.exports = { getLiveness, getHealthStatus };
