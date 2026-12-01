const dotenv = require("dotenv");
const { z } = require("zod");

// Load .env once for the whole app; real env vars take precedence
dotenv.config({ quiet: true });

// "true"/"false" env strings → booleans, with a per-variable default
const booleanFlag = (defaultValue) =>
  z
    .enum(["true", "false"])
    .default(defaultValue ? "true" : "false")
    .transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(""),
  DB_LOGGING: booleanFlag(false),
  // Encrypted connection to Amazon RDS (verifies RDS's certificate). Leave false locally
  DB_SSL_RDS: booleanFlag(false),

  APP_URL: z.url().default("http://localhost:5173"),

  JWT_ACCESS_SECRET: z.string().min(32, "must be at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_SECURE: booleanFlag(true),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default("Maidaan <maidaan.app@gmail.com>"),

  AWS_REGION: z.string().default("ap-south-1"),
  AWS_S3_BUCKET: z.string().optional(),
  // Only for local emulators (MinIO/moto); leave empty for real AWS
  S3_ENDPOINT: z.url().optional(),
  // Image links: reused for half of this, valid for all of it (12 h → same link for 6 h)
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().max(604800).default(43200),

  GOOGLE_MAPS_API_KEY: z.string().optional(),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Only for a local mock gateway in development/test; never set in production
  RAZORPAY_API_URL: z.url().optional(),
  // Platform convenience fee on online entry-fee payments (2% gateway + 18% GST)
  // YouTube oEmbed (public, no key); overridable only for local tests
  YOUTUBE_OEMBED_URL: z.url().default("https://www.youtube.com/oembed"),
  CONVENIENCE_FEE_PERCENT: z.coerce.number().min(0).max(10).default(2.36),

  // Background jobs (emails, notifications, reminders) and Socket.IO fan-out. Without it (local dev,
  // unit tests) jobs run in-process straight away and delayed jobs only live until a restart
  REDIS_URL: z.string().optional(),
  // Run the queue workers inside the API process; set false when `npm run worker` runs them separately
  RUN_WORKERS: booleanFlag(true),

  // Error monitoring (Sentry). Empty = off
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
  // Release name for error reports, e.g. the git commit (set by deploy.sh)
  APP_VERSION: z.string().optional(),

  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60 * 1000),
  // Visitors, per IP
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Signed-in users, per user (CGNAT puts many phones behind one IP)
  RATE_LIMIT_USER_MAX: z.coerce.number().int().positive().default(600),
  // Live match polls, per IP per minute (their own budget)
  LIVE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
});

// Email and file storage are optional while developing, mandatory in production
const productionSchema = envSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV !== "production") return;
  [
    "SMTP_HOST",
    "SMTP_USER",
    "SMTP_PASS",
    "AWS_S3_BUCKET",
    "GOOGLE_MAPS_API_KEY",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
    "REDIS_URL",
  ].forEach((key) => {
    if (!env[key])
      ctx.addIssue({ code: "custom", path: [key], message: "is required in production" });
  });
  if (env.RAZORPAY_API_URL)
    ctx.addIssue({
      code: "custom",
      path: ["RAZORPAY_API_URL"],
      message: "must not be set in production",
    });
});

// Empty values from .env (e.g. "S3_ENDPOINT=") mean "not set", not an empty string
const rawEnv = Object.fromEntries(
  Object.entries(process.env).map(([key, value]) => [key, value === "" ? undefined : value]),
);

const parsed = productionSchema.safeParse(rawEnv);

// Fail fast with a readable list instead of crashing later on undefined config
if (!parsed.success) {
  const problems = parsed.error.issues.map(
    (issue) => `  - ${issue.path.join(".")}: ${issue.message}`,
  );
  console.error(`Invalid environment configuration:\n${problems.join("\n")}`);
  process.exit(1);
}

const env = parsed.data;

const config = Object.freeze({
  env: env.NODE_ENV,
  isProduction: env.NODE_ENV === "production",
  isTest: env.NODE_ENV === "test",
  port: env.PORT,
  logLevel: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  corsOrigins: env.CORS_ORIGINS,
  db: Object.freeze({
    host: env.DB_HOST,
    port: env.DB_PORT,
    name: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    logging: env.DB_LOGGING,
    sslRds: env.DB_SSL_RDS,
  }),
  appUrl: env.APP_URL.replace(/\/$/, ""),
  auth: Object.freeze({
    accessSecret: env.JWT_ACCESS_SECRET,
    accessExpiresIn: env.JWT_ACCESS_EXPIRES_IN,
    refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    cookieSameSite: env.COOKIE_SAME_SITE,
    cookieSecure: env.NODE_ENV === "production" || env.COOKIE_SAME_SITE === "none",
  }),
  mail: Object.freeze({
    isConfigured: Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS),
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.MAIL_FROM,
  }),
  storage: Object.freeze({
    isConfigured: Boolean(env.AWS_S3_BUCKET),
    region: env.AWS_REGION,
    bucket: env.AWS_S3_BUCKET,
    endpoint: env.S3_ENDPOINT,
    signedUrlTtlSeconds: env.S3_SIGNED_URL_TTL_SECONDS,
  }),
  googleMapsApiKey: env.GOOGLE_MAPS_API_KEY,
  youtube: Object.freeze({ oembedUrl: env.YOUTUBE_OEMBED_URL }),
  payments: Object.freeze({
    isConfigured: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    apiUrl: env.RAZORPAY_API_URL,
    // Basis points keep fee maths in integers (2.36% → 236)
    convenienceFeeBps: Math.round(env.CONVENIENCE_FEE_PERCENT * 100),
  }),
  redis: Object.freeze({ url: env.REDIS_URL, isConfigured: Boolean(env.REDIS_URL) }),
  runWorkers: env.RUN_WORKERS,
  sentry: Object.freeze({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.APP_VERSION,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  }),
  rateLimit: Object.freeze({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
    userMax: env.RATE_LIMIT_USER_MAX,
    livePerMinute: env.LIVE_RATE_LIMIT_PER_MINUTE,
    authMax: env.AUTH_RATE_LIMIT_MAX,
  }),
});

module.exports = config;
