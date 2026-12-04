const jwt = require("jsonwebtoken");
const config = require("../config/env");
const trustedDeviceRepository = require("../repositories/trustedDevice.repository");
const userRepository = require("../repositories/user.repository");
const otpService = require("./otp.service");
const ApiError = require("../utils/ApiError");
const { generateToken, sha256 } = require("../utils/crypto");
const { JWT_OPTIONS, OTP_PURPOSE, TWO_FACTOR } = require("../constants/auth.constants");
const { ACCOUNT_STATUS, TWO_FACTOR_ROLES } = require("../constants/user.constants");

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRED_MESSAGE = "Your sign-in took too long. Please log in again.";

const requiresTwoFactor = (user) => TWO_FACTOR_ROLES.includes(user.accountRole);

const isTrustedDevice = async (user, deviceToken) => {
  if (!deviceToken) return false;
  const device = await trustedDeviceRepository.findActiveTrustedDevice(
    user.id,
    sha256(deviceToken),
  );
  if (!device) return false;
  await trustedDeviceRepository.touchTrustedDevice(device);
  return true;
};

// a****@gmail.com: enough to recognise the inbox without revealing the address
const maskEmail = (email) => {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}${"*".repeat(Math.max(1, name.length - 1))}@${domain}`;
};

// Short-lived, single-purpose token: proves the password step passed, nothing else
const signChallenge = (user) =>
  jwt.sign({ purpose: "two-factor" }, config.auth.accessSecret, {
    subject: user.uuid,
    expiresIn: TWO_FACTOR.CHALLENGE_TTL,
    issuer: JWT_OPTIONS.ISSUER,
    audience: TWO_FACTOR.CHALLENGE_AUDIENCE,
    algorithm: JWT_OPTIONS.ALGORITHM,
  });

const findChallengeUser = async (challengeToken) => {
  let payload;
  try {
    payload = jwt.verify(challengeToken, config.auth.accessSecret, {
      issuer: JWT_OPTIONS.ISSUER,
      audience: TWO_FACTOR.CHALLENGE_AUDIENCE,
      algorithms: [JWT_OPTIONS.ALGORITHM],
    });
  } catch {
    throw ApiError.unauthorized(EXPIRED_MESSAGE);
  }
  const user = await userRepository.findUserByUuid(payload.sub);
  if (!user || user.accountStatus !== ACCOUNT_STATUS.VERIFIED || !requiresTwoFactor(user))
    throw ApiError.unauthorized(EXPIRED_MESSAGE);
  return user;
};

// Sends a code unless one was sent moments ago (a double-clicked login reuses it)
const startChallenge = async (user) => {
  if (!(await otpService.hasRecentOpenOtp(user, OTP_PURPOSE.LOGIN_TWO_FACTOR)))
    await otpService.issueOtp(user, OTP_PURPOSE.LOGIN_TWO_FACTOR);
  return {
    twoFactorRequired: true,
    challengeToken: signChallenge(user),
    maskedEmail: maskEmail(user.email),
  };
};

const resendCode = async (challengeToken) => {
  const user = await findChallengeUser(challengeToken);
  await otpService.issueOtp(user, OTP_PURPOSE.LOGIN_TWO_FACTOR);
  return { maskedEmail: maskEmail(user.email) };
};

const rememberDevice = async (user, context) => {
  const token = generateToken();
  await trustedDeviceRepository.createTrustedDevice({
    userId: user.id,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + TWO_FACTOR.TRUSTED_DEVICE_DAYS * DAY_MS),
    platform: context.platform,
    userAgent: context.userAgent?.slice(0, 255) ?? null,
  });
  return token;
};

const completeChallenge = async ({ challengeToken, otp, rememberThisDevice }, context) => {
  const user = await findChallengeUser(challengeToken);
  await otpService.verifyOtp(user, OTP_PURPOSE.LOGIN_TWO_FACTOR, otp);
  const deviceToken = rememberThisDevice ? await rememberDevice(user, context) : null;
  return { user, deviceToken };
};

const forgetDevices = (userId, { transaction } = {}) =>
  trustedDeviceRepository.deleteUserTrustedDevices(userId, { transaction });

module.exports = {
  requiresTwoFactor,
  isTrustedDevice,
  maskEmail,
  startChallenge,
  resendCode,
  completeChallenge,
  forgetDevices,
};
