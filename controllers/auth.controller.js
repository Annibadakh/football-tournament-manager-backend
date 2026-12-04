const config = require("../config/env");
const authService = require("../services/auth.service");
const tokenService = require("../services/token.service");
const twoFactorService = require("../services/twoFactor.service");
const userService = require("../services/user.service");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");
const { getClientContext } = require("../utils/requestContext");
const {
  CLIENT_PLATFORM,
  REFRESH_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  TWO_FACTOR,
} = require("../constants/auth.constants");
const { HTTP_STATUS } = require("../constants/common.constants");

const DAY_MS = 24 * 60 * 60 * 1000;

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: config.auth.cookieSecure,
  sameSite: config.auth.cookieSameSite,
  path: REFRESH_COOKIE.PATH,
});

const deviceCookieOptions = () => ({
  httpOnly: true,
  secure: config.auth.cookieSecure,
  sameSite: config.auth.cookieSameSite,
  path: TRUSTED_DEVICE_COOKIE.PATH,
});

// Web keeps the refresh (and remembered-device) token in httpOnly cookies; apps get them in the body
const sendSession = async (
  req,
  res,
  { user, session, deviceToken = null },
  { message, status = HTTP_STATUS.OK },
) => {
  const isWeb = getClientContext(req).platform === CLIENT_PLATFORM.WEB;
  if (isWeb) {
    res.cookie(REFRESH_COOKIE.NAME, session.refreshToken, {
      ...refreshCookieOptions(),
      maxAge: config.auth.refreshTokenTtlDays * DAY_MS,
    });
    if (deviceToken) {
      res.cookie(TRUSTED_DEVICE_COOKIE.NAME, deviceToken, {
        ...deviceCookieOptions(),
        maxAge: TWO_FACTOR.TRUSTED_DEVICE_DAYS * DAY_MS,
      });
    }
  }
  const data = {
    user: await userService.getMyProfile(user.id),
    accessToken: session.accessToken,
    ...(!isWeb && { refreshToken: session.refreshToken }),
    ...(!isWeb && deviceToken && { deviceToken }),
  };
  return sendSuccess(res, { data, message, status });
};

const readRefreshToken = (req) =>
  req.cookies?.[REFRESH_COOKIE.NAME] ?? req.validated?.body?.refreshToken;

const register = async (req, res) => {
  const result = await authService.register(req.validated.body, getClientContext(req));
  return sendSession(req, res, result, {
    message: "Account created. Check your email for the verification code.",
    status: HTTP_STATUS.CREATED,
  });
};

const login = async (req, res) => {
  const deviceToken = req.cookies?.[TRUSTED_DEVICE_COOKIE.NAME] ?? req.validated.body.deviceToken;
  const result = await authService.login(
    { ...req.validated.body, deviceToken },
    getClientContext(req),
  );
  if (result.challenge) {
    return sendSuccess(res, {
      data: result.challenge,
      message: `Enter the sign-in code we sent to ${result.challenge.maskedEmail}`,
    });
  }
  return sendSession(req, res, result, { message: "Logged in successfully" });
};

const completeTwoFactor = async (req, res) => {
  const result = await authService.completeTwoFactorLogin(
    {
      challengeToken: req.validated.body.challengeToken,
      otp: req.validated.body.otp,
      rememberThisDevice: req.validated.body.rememberDevice,
    },
    getClientContext(req),
  );
  return sendSession(req, res, result, { message: "Logged in successfully" });
};

const resendTwoFactorCode = async (req, res) => {
  const { maskedEmail } = await twoFactorService.resendCode(req.validated.body.challengeToken);
  return sendSuccess(res, { message: `A new code was sent to ${maskedEmail}` });
};

const refresh = async (req, res) => {
  const refreshToken = readRefreshToken(req);
  if (!refreshToken) throw ApiError.unauthorized("Your session has expired. Please log in again.");
  const result = await tokenService.rotateRefreshToken(refreshToken, getClientContext(req));
  return sendSession(req, res, result, { message: "Session refreshed" });
};

const logout = async (req, res) => {
  await tokenService.revokeSession(readRefreshToken(req));
  res.clearCookie(REFRESH_COOKIE.NAME, refreshCookieOptions());
  return sendSuccess(res, { message: "Logged out" });
};

const logoutAll = async (req, res) => {
  await tokenService.revokeAllSessions(req.user.id);
  await twoFactorService.forgetDevices(req.user.id);
  res.clearCookie(REFRESH_COOKIE.NAME, refreshCookieOptions());
  res.clearCookie(TRUSTED_DEVICE_COOKIE.NAME, deviceCookieOptions());
  return sendSuccess(res, { message: "Logged out from all devices" });
};

const sendEmailOtp = async (req, res) => {
  await authService.sendEmailVerificationOtp(req.user);
  return sendSuccess(res, { message: "Verification code sent to your email" });
};

const verifyEmail = async (req, res) => {
  const user = await authService.verifyEmail(req.user, req.validated.body);
  return sendSuccess(res, {
    data: await userService.getMyProfile(user.id),
    message: "Your account is verified",
  });
};

const sendPasswordResetOtp = async (req, res) => {
  await authService.requestPasswordReset(req.validated.body);
  return sendSuccess(res, {
    message: "If an account exists for this email, a reset code has been sent",
  });
};

const resetPassword = async (req, res) => {
  await authService.resetPassword(req.validated.body);
  return sendSuccess(res, { message: "Password updated. Please log in with your new password." });
};

module.exports = {
  register,
  login,
  completeTwoFactor,
  resendTwoFactorCode,
  refresh,
  logout,
  logoutAll,
  sendEmailOtp,
  verifyEmail,
  sendPasswordResetOtp,
  resetPassword,
  sendSession,
};
