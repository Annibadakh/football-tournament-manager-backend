const { ipKeyGenerator, rateLimit } = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const config = require("../config/env");
const logger = require("../config/logger");
const { createRedisConnection } = require("../config/redis");
const tokenService = require("../services/token.service");
const ApiError = require("../utils/ApiError");
const { ERROR_CODES, HTTP_STATUS } = require("../constants/common.constants");

const ONE_MINUTE_MS = 60 * 1000;

// Counters live in Redis so every API server shares them; without Redis each process counts alone
const redis = createRedisConnection("rate-limit", { maxRetriesPerRequest: 1 });
const storeFor = (prefix) =>
  redis
    ? new RedisStore({ prefix: `rl:${prefix}:`, sendCommand: (...args) => redis.call(...args) })
    : undefined;

// Signed-in requests are counted per user; the token is checked (no database) so a fake one
// can't pick someone else's budget
const verifiedUserId = (req) => {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  if (scheme !== "Bearer" || !token) return null;
  try {
    return tokenService.verifyAccessToken(token).sub;
  } catch {
    return null;
  }
};

// Worked out once per request (both the key and the limit need it)
const userIdFromRequest = (req) => {
  if (req.rateLimitUserId === undefined) req.rateLimitUserId = verifiedUserId(req);
  return req.rateLimitUserId;
};

const ipKey = (req) => `ip:${ipKeyGenerator(req.ip)}`;

const isLivePoll = (req) => req.method === "GET" && /^\/matches\/[^/]+\/live$/.test(req.path);

const createLimiter = ({ prefix, windowMs, limit, keyGenerator = ipKey, skip }) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator,
    store: storeFor(prefix),
    // If Redis is down, let requests through rather than fail them all
    passOnStoreError: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: (req) => config.isTest || Boolean(skip?.(req)),
    // Route through the error middleware so the response keeps the standard envelope
    handler: (req, res, next) => {
      logger.info({ key: req.rateLimitKey, prefix }, "Rate limited");
      next(
        new ApiError(
          HTTP_STATUS.TOO_MANY_REQUESTS,
          ERROR_CODES.RATE_LIMITED,
          "Too many requests. Please try again later.",
        ),
      );
    },
  });

// Everything under /api/v1 except live polls: 600 per user, or 300 per IP for visitors
const apiLimiter = createLimiter({
  prefix: "api",
  windowMs: config.rateLimit.windowMs,
  limit: (req) => (userIdFromRequest(req) ? config.rateLimit.userMax : config.rateLimit.max),
  keyGenerator: (req) => {
    const userId = userIdFromRequest(req);
    req.rateLimitKey = userId ? `user:${userId}` : ipKey(req);
    return req.rateLimitKey;
  },
  skip: isLivePoll,
});

// Live match polls have their own per-minute budget, so a crowd at a ground (one IP) keeps updating
const liveLimiter = createLimiter({
  prefix: "live",
  windowMs: ONE_MINUTE_MS,
  limit: config.rateLimit.livePerMinute,
});

// Login, OTP and password reset
const authLimiter = createLimiter({
  prefix: "auth",
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.authMax,
});

module.exports = { apiLimiter, liveLimiter, authLimiter, isLivePoll };
