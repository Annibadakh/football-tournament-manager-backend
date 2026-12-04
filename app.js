const crypto = require("crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const compression = require("compression");
const cors = require("cors");
const helmet = require("helmet");
const pinoHttp = require("pino-http");
const config = require("./config/env");
const logger = require("./config/logger");
const routes = require("./routes");
const { registerCacheInvalidation } = require("./services/cacheInvalidation.service");
const { apiLimiter } = require("./middlewares/rateLimit.middleware");
const { notFoundHandler, errorHandler } = require("./middlewares/error.middleware");
const { REQUEST_BODY_LIMIT, API_PREFIX } = require("./constants/common.constants");
const { runWithRequestStore } = require("./utils/requestStore");

// Clears tournament and live caches whenever their data changes
registerCacheInvalidation();

const app = express();

// Behind a proxy (Render/Nginx) so rate limiting sees the real client IP
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    // Live polls and health checks would flood the logs; errors are still logged by the error handler
    autoLogging: { ignore: (req) => /\/live(\?|$)|\/health(\/live)?$/.test(req.url) },
    genReqId: (req, res) => {
      const requestId = req.headers["x-request-id"] || crypto.randomUUID();
      res.setHeader("X-Request-Id", requestId);
      return requestId;
    },
  }),
);

// Request id + IP for logs, audit entries and the jobs this request queues
app.use((req, res, next) => runWithRequestStore({ requestId: req.id, ipAddress: req.ip }, next));

// Allow images served from this API to be embedded by the frontend origin
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: config.corsOrigins, credentials: true }));
// gzip/brotli-free compression for JSON (PDF streams are already compressed)
app.use(compression());
// Razorpay signs the exact bytes, so the webhook keeps its raw body
app.use(`${API_PREFIX}/payments/webhook`, express.raw({ type: "*/*", limit: REQUEST_BODY_LIMIT }));
app.use(express.json({ limit: REQUEST_BODY_LIMIT }));
app.use(cookieParser());

app.use(API_PREFIX, apiLimiter, routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
