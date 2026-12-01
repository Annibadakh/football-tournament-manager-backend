// The home page: viewer location, CMS items and the four feed sections, cached per location
const placeRepository = require("../repositories/place.repository");
const feedRepository = require("../repositories/feed.repository");
const cache = require("./cache.service");
const cmsService = require("./cms.service");
const storageService = require("./storage.service");
const ApiError = require("../utils/ApiError");
const { todayInAppTimezone } = require("../utils/date");
const { PUBLIC_STATUSES, TOURNAMENT_STATUS } = require("../constants/tournament.constants");
const { FEED_RULES, FEED_SCOPE, PLAYER_SCORE } = require("../constants/feed.constants");
const { HOME_CONTENT_VERSION_KEY } = require("../constants/cache.constants");

const KM = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- location ----------

const presentLocation = (place, source) =>
  place && {
    source,
    placeId: place.uuid,
    label: place.city ?? place.name,
    city: place.city ?? null,
    district: place.district ?? null,
    state: place.state ?? null,
    latitude: Number(place.latitude),
    longitude: Number(place.longitude),
  };

/**
 * placeId (a city the viewer picked or their profile city) or GPS coordinates → location.
 * GPS uses the nearest stored place within 30 km for its city / district / state.
 */
const resolveLocation = async ({ placeId, latitude, longitude }) => {
  if (placeId) {
    const place = await placeRepository.findPlaceByUuid(placeId);
    if (!place)
      throw ApiError.badRequest("Unknown place", [{ field: "placeId", message: "Unknown place" }]);
    return presentLocation(place, "place");
  }
  if (latitude == null || longitude == null) return null;
  const nearest = await feedRepository.findNearestPlace({
    latitude,
    longitude,
    radiusMeters: FEED_RULES.LOCATE_RADIUS_KM * KM,
  });
  return nearest
    ? {
        ...presentLocation(nearest, "gps"),
        latitude: Number(latitude),
        longitude: Number(longitude),
      }
    : {
        source: "gps",
        placeId: null,
        label: "your location",
        city: null,
        district: null,
        state: null,
        latitude: Number(latitude),
        longitude: Number(longitude),
      };
};

// ---------- presenters ----------

const presentFeedTournament = async (tournament, championsById) => {
  const distanceMeters = tournament.get("distanceMeters");
  return {
    id: tournament.uuid,
    slug: tournament.slug,
    name: tournament.name,
    status: tournament.status,
    logoUrl: await storageService.getReadUrl(tournament.logoKey),
    bannerUrl: await storageService.getReadUrl(tournament.bannerKey),
    startDate: tournament.startDate,
    endDate: tournament.endDate,
    registrationDeadline: tournament.registrationDeadline,
    isRegistrationOpen:
      tournament.status === TOURNAMENT_STATUS.REGISTRATION_OPEN &&
      (!tournament.registrationDeadline || tournament.registrationDeadline >= todayInAppTimezone()),
    entryFee: tournament.entryFee === null ? null : Number(tournament.entryFee),
    gameFormat: tournament.gameFormat?.name ?? null,
    city: tournament.city?.city ?? tournament.city?.name ?? null,
    venue: tournament.venue?.name ?? null,
    distanceKm: distanceMeters == null ? null : Math.round(Number(distanceMeters) / 100) / 10,
    liveMatchCount: Number(tournament.get("liveMatchCount") ?? 0),
    champions: championsById.get(tournament.id) ?? [],
  };
};

// ---------- sections ----------

const SECTIONS = [
  {
    key: "live",
    statuses: [TOURNAMENT_STATUS.ONGOING],
    order: ["live", "distance", ["startDate", "ASC"]],
  },
  {
    key: "upcoming",
    statuses: [TOURNAMENT_STATUS.REGISTRATION_OPEN],
    order: [["startDate", "ASC"], "distance"],
  },
  {
    key: "completed",
    statuses: [TOURNAMENT_STATUS.COMPLETED],
    recentOnly: true,
    order: [["endDate", "DESC"], "distance"],
  },
];

const nearOf = (location) =>
  location && {
    latitude: location.latitude,
    longitude: location.longitude,
    radiusMeters: FEED_RULES.NEAR_RADIUS_KM * KM,
  };

// Near the viewer first; if nothing is near, all of India (the section says which)
const withFallback = async (location, query) => {
  if (location) {
    const near = await query(nearOf(location));
    if (near.length) return { scope: FEED_SCOPE.NEAR, rows: near };
  }
  return { scope: FEED_SCOPE.INDIA, rows: await query(null) };
};

const buildTournamentSection = async (section, location) => {
  const endedOnOrAfter = section.recentOnly
    ? todayInAppTimezone(new Date(Date.now() - FEED_RULES.COMPLETED_WITHIN_DAYS * DAY_MS))
    : null;
  const { scope, rows } = await withFallback(location, (near) =>
    feedRepository.findFeedTournaments({
      statuses: section.statuses,
      near,
      endedOnOrAfter,
      order: section.order,
      limit: FEED_RULES.SECTION_SIZE,
    }),
  );
  const championsById = new Map();
  if (section.key === "completed") {
    (await feedRepository.findChampions(rows.map((row) => row.id))).forEach((award) => {
      const list = championsById.get(award.tournamentId) ?? [];
      list.push({ id: award.team.uuid, name: award.team.name, shortName: award.team.shortName });
      championsById.set(award.tournamentId, list);
    });
  }
  return {
    key: section.key,
    scope,
    items: await Promise.all(rows.map((row) => presentFeedTournament(row, championsById))),
  };
};

const buildPlayersSection = async (location) => {
  const since = new Date(Date.now() - FEED_RULES.PLAYER_STATS_DAYS * DAY_MS);
  const { scope, rows } = await withFallback(location, (near) =>
    feedRepository.findTopPlayers({
      since,
      near,
      weights: PLAYER_SCORE,
      limit: FEED_RULES.PLAYERS_SIZE,
    }),
  );
  const cities = new Map(
    (
      await feedRepository.findPlacesByIds([
        ...new Set(rows.map((r) => r.cityPlaceId).filter(Boolean)),
      ])
    ).map((place) => [place.id, place.city ?? place.name]),
  );
  return {
    key: "players",
    scope,
    items: await Promise.all(
      rows.map(async (row) => ({
        id: row.uuid,
        fullName: row.fullName,
        photoUrl: await storageService.getReadUrl(row.photoKey),
        city: cities.get(row.cityPlaceId) ?? null,
        stats: {
          goals: Number(row.goals),
          assists: Number(row.assists),
          potm: Number(row.potm),
          matches: Number(row.apps),
        },
      })),
    ),
  };
};

// ---------- home ----------

const locationKey = (query) =>
  query.placeId
    ? `p:${query.placeId}`
    : query.latitude != null && query.longitude != null
      ? `g:${Number(query.latitude).toFixed(2)},${Number(query.longitude).toFixed(2)}`
      : "india";

const buildHome = async (query) => {
  const location = await resolveLocation(query);
  const [content, ...sections] = await Promise.all([
    cmsService.getServingContent(location),
    ...SECTIONS.map((section) => buildTournamentSection(section, location)),
    buildPlayersSection(location),
  ]);
  return {
    location,
    nearRadiusKm: FEED_RULES.NEAR_RADIUS_KM,
    content,
    sections: sections.filter((section) => section.items.length),
  };
};

// GPS is rounded to ~1 km for the cache key; the response is the same for everyone there
const getHome = async (query) => {
  const cmsVersion = (await cache.get(HOME_CONTENT_VERSION_KEY)) ?? 0;
  return cache.remember(`home:${cmsVersion}:${locationKey(query)}`, FEED_RULES.CACHE_SECONDS, () =>
    buildHome(query),
  );
};

const CITY_LIST_SIZE = 20;
const CITY_LIST_CACHE_SECONDS = 600;

// The city chooser: cities with public tournaments, most tournaments first
const listCities = ({ search }) =>
  cache.remember(`home:cities:${(search ?? "").toLowerCase()}`, CITY_LIST_CACHE_SECONDS, async () =>
    (
      await feedRepository.findTournamentCities({
        statuses: PUBLIC_STATUSES,
        search: search?.trim() || null,
        limit: CITY_LIST_SIZE,
      })
    ).map((row) => ({ ...row, tournaments: Number(row.tournaments) })),
  );

module.exports = { getHome, buildHome, resolveLocation, locationKey, listCities };
