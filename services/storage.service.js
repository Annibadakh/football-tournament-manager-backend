const {
  S3Client,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");
const { createPresignedPost } = require("@aws-sdk/s3-presigned-post");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const config = require("../config/env");
const logger = require("../config/logger");
const ApiError = require("../utils/ApiError");
const { ERROR_CODES, EXTERNAL_TIMEOUT_MS, HTTP_STATUS } = require("../constants/common.constants");

// Credentials come from the standard AWS env vars or the host's IAM role
// The SDK retries failed calls 3 times with backoff; timeouts stop a call from hanging
const s3 = new S3Client({
  region: config.storage.region,
  requestHandler: {
    connectionTimeout: EXTERNAL_TIMEOUT_MS.STORAGE_CONNECT,
    requestTimeout: EXTERNAL_TIMEOUT_MS.STORAGE_REQUEST,
  },
  ...(config.storage.endpoint && { endpoint: config.storage.endpoint, forcePathStyle: true }),
});

const assertStorageConfigured = () => {
  if (!config.storage.isConfigured) {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      "File uploads are not configured",
    );
  }
};

// S3 enforces both conditions, so oversized or wrong-type files are rejected at upload time
const createUploadPost = async ({ key, contentType, maxBytes, expiresInSeconds }) => {
  assertStorageConfigured();
  return createPresignedPost(s3, {
    Bucket: config.storage.bucket,
    Key: key,
    Conditions: [
      ["content-length-range", 1, maxBytes],
      ["eq", "$Content-Type", contentType],
    ],
    Fields: { "Content-Type": contentType },
    Expires: expiresInSeconds,
  });
};

const getObjectMetadata = async (key) => {
  assertStorageConfigured();
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: config.storage.bucket, Key: key }));
    return { size: head.ContentLength, contentType: head.ContentType };
  } catch (err) {
    if (err.$metadata?.httpStatusCode === 404 || err.name === "NotFound") return null;
    throw err;
  }
};

// Bucket is private; every read goes through a short-lived signed URL
// ---------- image links ----------
// Every image is signed for a fixed time window, so the same image keeps the same link for
// hours and browsers can cache it (a new signature per response made every load a download).
// A link signed at the start of a window stays valid for two windows, so a link handed out
// near the end of a window still works for at least one full window.
const READ_WINDOW_SECONDS = Math.max(60, Math.floor(config.storage.signedUrlTtlSeconds / 2));
const READ_URL_CACHE_MAX = 5000;
const readUrlCache = new Map();

const windowStart = (now = Date.now()) =>
  Math.floor(now / (READ_WINDOW_SECONDS * 1000)) * READ_WINDOW_SECONDS * 1000;

const signReadUrl = (key, signedAt) =>
  getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: config.storage.bucket,
      Key: key,
      // S3 sends this header back, so browsers keep the image for the rest of the window
      ResponseCacheControl: `private, max-age=${READ_WINDOW_SECONDS}, immutable`,
    }),
    { expiresIn: READ_WINDOW_SECONDS * 2, signingDate: new Date(signedAt) },
  );

const getReadUrl = (key, { now = Date.now() } = {}) => {
  if (!key || !config.storage.isConfigured) return Promise.resolve(null);
  const signedAt = windowStart(now);
  const cacheKey = `${key}|${signedAt}`;
  if (!readUrlCache.has(cacheKey)) {
    if (readUrlCache.size >= READ_URL_CACHE_MAX)
      readUrlCache.delete(readUrlCache.keys().next().value);
    readUrlCache.set(
      cacheKey,
      signReadUrl(key, signedAt).catch((err) => {
        readUrlCache.delete(cacheKey);
        throw err;
      }),
    );
  }
  return readUrlCache.get(cacheKey);
};

// Old files are cleaned up best-effort; a failed delete must not fail the user's request
const deleteObjectQuietly = async (key) => {
  if (!key || !config.storage.isConfigured) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: config.storage.bucket, Key: key }));
  } catch (err) {
    logger.warn({ err, key }, "Failed to delete old file");
  }
};

module.exports = {
  createUploadPost,
  getObjectMetadata,
  getReadUrl,
  deleteObjectQuietly,
  READ_WINDOW_SECONDS,
};
