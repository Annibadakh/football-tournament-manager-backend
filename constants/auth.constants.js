const OTP_PURPOSE = Object.freeze({
  EMAIL_VERIFY: 1,
  PASSWORD_RESET: 2,
  LOGIN_TWO_FACTOR: 3,
});

const OTP_RULES = Object.freeze({
  LENGTH: 6,
  TTL_MINUTES: 10,
  MAX_ATTEMPTS: 5,
  RESEND_COOLDOWN_SECONDS: 60,
});

const CLIENT_PLATFORM = Object.freeze({
  WEB: "web",
  ANDROID: "android",
  IOS: "ios",
});

const REFRESH_COOKIE = Object.freeze({
  NAME: "maidaan_rt",
  // Cookie is only sent to auth endpoints, never to the rest of the API
  PATH: "/api/v1/auth",
});

// Failed passwords per account (on top of the per-IP limiter)
const LOGIN_LOCK = Object.freeze({
  MAX_FAILURES: 5,
  WINDOW_MINUTES: 15,
  LOCK_MINUTES: 15,
});

// Second login step for these roles; a remembered device skips it
const TWO_FACTOR = Object.freeze({
  CHALLENGE_TTL: "10m",
  CHALLENGE_AUDIENCE: "maidaan-two-factor",
  TRUSTED_DEVICE_DAYS: 30,
});

const TRUSTED_DEVICE_COOKIE = Object.freeze({
  NAME: "maidaan_td",
  PATH: "/api/v1/auth",
});

const JWT_OPTIONS = Object.freeze({
  ISSUER: "maidaan-api",
  AUDIENCE: "maidaan-clients",
  ALGORITHM: "HS256",
});

module.exports = {
  OTP_PURPOSE,
  OTP_RULES,
  CLIENT_PLATFORM,
  REFRESH_COOKIE,
  JWT_OPTIONS,
  LOGIN_LOCK,
  TWO_FACTOR,
  TRUSTED_DEVICE_COOKIE,
};
