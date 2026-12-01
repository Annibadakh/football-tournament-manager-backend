const IORedis = require("ioredis");
const config = require("./env");
const logger = require("./logger");

// BullMQ needs its own blocking connections, so callers create one per use;
// maxRetriesPerRequest: null is required by BullMQ workers
const createRedisConnection = (name) => {
  if (!config.redis.isConfigured) return null;
  const connection = new IORedis(config.redis.url, {
    maxRetriesPerRequest: null,
    connectionName: `maidaan-${name}`,
  });
  connection.on("error", (err) => logger.error({ err, connection: name }, "Redis error"));
  return connection;
};

module.exports = { createRedisConnection };
