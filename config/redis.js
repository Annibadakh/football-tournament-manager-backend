const IORedis = require("ioredis");
const config = require("./env");
const logger = require("./logger");

// BullMQ needs its own blocking connections, so callers create one per use;
// maxRetriesPerRequest: null is required by BullMQ workers
const createRedisConnection = (name, options = {}) => {
  if (!config.redis.isConfigured) return null;
  const connection = new IORedis(config.redis.url, {
    maxRetriesPerRequest: null,
    connectionName: `maidaan-${name}`,
    ...options,
  });
  connection.on("error", (err) => logger.error({ err, connection: name }, "Redis error"));
  return connection;
};

// One shared connection for caches and rate limits. It fails fast while Redis is down
// (no queueing), so callers fall back to the database instead of hanging.
let sharedClient;
const getSharedRedis = () => {
  if (!config.redis.isConfigured) return null;
  sharedClient ??= createRedisConnection("shared", {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  return sharedClient;
};

const closeSharedRedis = async () => {
  if (sharedClient) await sharedClient.quit().catch(() => {});
  sharedClient = null;
};

module.exports = { createRedisConnection, getSharedRedis, closeSharedRedis };
