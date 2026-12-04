const pino = require("pino");
const config = require("./env");
const { getRequestStore } = require("../utils/requestStore");

// Pretty output for local dev, structured JSON everywhere else
const logger = pino({
  level: config.logLevel,
  transport:
    config.env === "development"
      ? { target: "pino-pretty", options: { colorize: true } }
      : undefined,
  redact: ["req.headers.authorization", "req.headers.cookie", "*.password"],
  // Every line logged while handling a request (or a job it queued) carries that request's id
  mixin: () => {
    const { requestId } = getRequestStore();
    return requestId ? { requestId } : {};
  },
});

module.exports = logger;
