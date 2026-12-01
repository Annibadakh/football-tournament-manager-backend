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

// One shared connection for caches and rate limits. Commands wait for the connection at start-up
// but give up after a second while Redis is down, so callers fall back to the database.
let sharedClient;
const getSharedRedis = () => {
  if (!config.redis.isConfigured) return null;
  sharedClient ??= createRedisConnection("shared", {
    maxRetriesPerRequest: 1,
    commandTimeout: 1000,
  });
  return sharedClient;
};

const closeSharedRedis = async () => {
  if (sharedClient) await sharedClient.quit().catch(() => {});
  sharedClient = null;
};

module.exports = { createRedisConnection, getSharedRedis, closeSharedRedis };
