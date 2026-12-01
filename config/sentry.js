const Sentry = require("@sentry/node");
const config = require("./env");

// Error monitoring. Privacy: only the user's public id goes with an error. Request bodies,
// cookies, auth headers, IP addresses and secret link tokens are removed before sending.
const SECRET_PATH_PATTERNS = [/\/invites\/[^/?#]+/g];

const scrubUrl = (url) =>
  SECRET_PATH_PATTERNS.reduce((value, pattern) => value.replace(pattern, "/invites/[token]"), url)
    // Query strings can carry tokens (e.g. OTP links); keep only the path
    .split("?")[0];

const scrubEvent = (event) => {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.headers) {
      const headers = { ...event.request.headers };
      delete headers.authorization;
      delete headers.cookie;
      event.request.headers = headers;
    }
    if (event.request.url) event.request.url = scrubUrl(event.request.url);
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  return event;
};

let isEnabled = false;

const initSentry = () => {
  if (!config.sentry.dsn || isEnabled) return;
  Sentry.init({
    dsn: config.sentry.dsn,
    environment: config.sentry.environment,
    release: config.sentry.release,
    sendDefaultPii: false,
    tracesSampleRate: config.sentry.tracesSampleRate,
    beforeSend: scrubEvent,
  });
  isEnabled = true;
};

/** Reports an unexpected error (5xx, failed job). Expected errors (4xx) are never sent. */
const reportError = (err, { userId, requestId, route, job } = {}) => {
  if (!isEnabled) return;
  Sentry.withScope((scope) => {
    if (userId) scope.setUser({ id: userId });
    if (requestId) scope.setTag("request_id", requestId);
    if (route) scope.setTag("route", route);
    if (job) scope.setTags({ queue: job.queue, job: job.name });
    Sentry.captureException(err);
  });
};

const flushSentry = (timeoutMs = 2000) => (isEnabled ? Sentry.flush(timeoutMs) : true);

module.exports = { initSentry, reportError, flushSentry, scrubEvent, scrubUrl };
