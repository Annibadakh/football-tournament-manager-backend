// Redis key prefix for caches (queues use "bull:", rate limits "rl:")
const CACHE_PREFIX = "cache:";

// Seconds. Tournament data is also cleared on every change, so TTLs are only a safety net
const CACHE_TTL = Object.freeze({
  LIVE: 60,
  TOURNAMENT_READS: 300,
  PLACES_AUTOCOMPLETE: 24 * 60 * 60,
});

// Public GETs anonymous visitors can share through a browser/CDN cache
const PUBLIC_CACHE_SECONDS = Object.freeze({ LIVE: 5, TOURNAMENT_READS: 15 });

// Bumped on every home content (CMS) change so the cached home page refreshes at once
const HOME_CONTENT_VERSION_KEY = "cmsv";

module.exports = { CACHE_PREFIX, CACHE_TTL, PUBLIC_CACHE_SECONDS, HOME_CONTENT_VERSION_KEY };
