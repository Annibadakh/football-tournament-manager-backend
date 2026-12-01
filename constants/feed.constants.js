// Home feed rules (plans/phase-9-home-feeds-cms.md)
const FEED_RULES = Object.freeze({
  NEAR_RADIUS_KM: 50,
  // GPS → the nearest stored place within this distance gives city / district / state
  LOCATE_RADIUS_KM: 30,
  SECTION_SIZE: 10,
  COMPLETED_WITHIN_DAYS: 30,
  PLAYER_STATS_DAYS: 90,
  PLAYERS_SIZE: 10,
  CACHE_SECONDS: 60,
});

// Player score in the "top performers" row
const PLAYER_SCORE = Object.freeze({ GOAL: 3, ASSIST: 2, POTM: 3, APPEARANCE: 1 });

const FEED_SCOPE = Object.freeze({ NEAR: "near", INDIA: "india" });

module.exports = { FEED_RULES, PLAYER_SCORE, FEED_SCOPE };
