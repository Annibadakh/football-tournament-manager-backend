const { z } = require("zod");
const { OTP_RULES } = require("../constants/auth.constants");
const { emailField, fullNameField, passwordField, phoneField } = require("./user.schema");
const { USER_RULES } = require("../constants/user.constants");

const otpField = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${OTP_RULES.LENGTH}}$`), `Enter the ${OTP_RULES.LENGTH}-digit code`);

// Consent must be given explicitly at sign-up (DPDP Act)
const acceptTermsField = z.literal(true, {
  error: "Please accept the Privacy Policy and Terms to continue",
});

// Web sends the remembered-device token as a cookie; apps send it in the body
const deviceTokenField = z.string().trim().min(1).max(200).optional();

const registerSchema = z.object({
  fullName: fullNameField,
  email: emailField,
  password: passwordField,
  acceptTerms: acceptTermsField,
});

const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Password is required").max(USER_RULES.PASSWORD_MAX),
  deviceToken: deviceTokenField,
});

const challengeTokenField = z.string().trim().min(1, "Sign-in expired").max(2000);

const twoFactorSchema = z.object({
  challengeToken: challengeTokenField,
  otp: otpField,
  rememberDevice: z.boolean().default(false),
});

const twoFactorResendSchema = z.object({ challengeToken: challengeTokenField });

// Web sends the refresh token as a cookie; the mobile app sends it in the body
const refreshSchema = z.object({ refreshToken: z.string().min(1).max(200).optional() });

const verifyEmailSchema = z.object({ otp: otpField, phone: phoneField });

const passwordResetRequestSchema = z.object({ email: emailField });

const passwordResetSchema = z.object({
  email: emailField,
  otp: otpField,
  newPassword: passwordField,
});

module.exports = {
  acceptTermsField,
  twoFactorSchema,
  twoFactorResendSchema,
  registerSchema,
  loginSchema,
  refreshSchema,
  verifyEmailSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
};
