// Runs the queue workers on their own (`npm run worker`), for when the API servers set RUN_WORKERS=false
const config = require("./config/env");
const logger = require("./config/logger");
const { sequelize } = require("./models");
const { startWorkers, closeQueues } = require("./jobs/queue");
const { initEmitterOnly, closeRealtime } = require("./services/realtime.service");
require("./jobs/handlers");

const start = async () => {
  if (!config.redis.isConfigured) {
    logger.fatal("REDIS_URL is required to run workers separately");
    process.exit(1);
  }
  await sequelize.authenticate();
  initEmitterOnly();
  startWorkers();

  const shutdown = async () => {
    await closeQueues();
    await closeRealtime();
    await sequelize.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
};

start();
