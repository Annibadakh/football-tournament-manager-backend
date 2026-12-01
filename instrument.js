// Loaded first by server.js and worker.js so Sentry sees errors from start-up onwards.
// Does nothing without SENTRY_DSN (local development, tests).
const { initSentry } = require("./config/sentry");

initSentry();
