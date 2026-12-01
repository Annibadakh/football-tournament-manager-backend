require("./instrument");
const http = require("http");
const config = require("./config/env");
const logger = require("./config/logger");
const app = require("./app");
const { sequelize } = require("./models");
const { initRealtime, closeRealtime } = require("./services/realtime.service");
const { startWorkers, closeQueues } = require("./jobs/queue");
const { closeSharedRedis } = require("./config/redis");
require("./jobs/handlers");
const { scheduleCleanup } = require("./services/maintenance.service");
const { scheduleCmsStatsFlush } = require("./services/cmsStats.service");

const SHUTDOWN_TIMEOUT_MS = 10000;

const startServer = async () => {
  try {
    await sequelize.authenticate();
    logger.info("Database connected");
  } catch (err) {
    logger.fatal({ err }, "Unable to connect to the database");
    process.exit(1);
  }

  const server = http.createServer(app);
  initRealtime(server);
  if (config.runWorkers) {
    startWorkers();
    scheduleCleanup();
    scheduleCmsStatsFlush();
  }
  if (!config.redis.isConfigured) {
    logger.warn("REDIS_URL not set: jobs run in-process and delayed reminders are lost on restart");
  }

  server.listen(config.port, () => {
    logger.info(`Server running on http://localhost:${config.port} (${config.env})`);
  });

  // Finish in-flight requests and jobs, then close connections before exiting
  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await closeQueues();
      await closeRealtime();
      await closeSharedRedis();
      await sequelize.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
};

startServer();
