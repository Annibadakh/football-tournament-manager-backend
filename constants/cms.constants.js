// Stored as TINYINT; labels live in the frontend
const CMS_KIND = Object.freeze({
  POSTER: 1,
  ANNOUNCEMENT: 2,
  AD: 3,
});

const CMS_TARGET_SCOPE = Object.freeze({
  STATE: 1,
  DISTRICT: 2,
  CITY: 3,
});

// How many of each kind the home page shows at once
const CMS_SLOT_LIMIT = Object.freeze({
  [CMS_KIND.POSTER]: 5,
  [CMS_KIND.ANNOUNCEMENT]: 1,
  [CMS_KIND.AD]: 2,
});

const CMS_RULES = Object.freeze({
  TITLE_MIN: 3,
  TITLE_MAX: 120,
  BODY_MAX: 500,
  CTA_MAX: 40,
  ADVERTISER_MAX: 120,
  URL_MAX: 500,
  MAX_TARGETS: 20,
  STATS_DAYS: 30,
  // Impression/click counters are written to MySQL this often
  FLUSH_EVERY_MS: 5 * 60 * 1000,
  MAX_IMPRESSION_IDS: 10,
});

// Admin list filter: derived from is_active and the time window
const CMS_STATUS = Object.freeze({
  LIVE: "live",
  SCHEDULED: "scheduled",
  EXPIRED: "expired",
  PAUSED: "paused",
});

module.exports = { CMS_KIND, CMS_TARGET_SCOPE, CMS_SLOT_LIMIT, CMS_RULES, CMS_STATUS };
