const { fn, literal } = require("sequelize");
const { Place } = require("../models");

// MySQL SRID 4326 points are lat-long; values are validated numbers, passed as escaped literals
const METERS_PER_DEGREE_LAT = 111320;

/**
 * Rectangle around a point (lat-long axis order, SRID 4326) for a fast MBRContains prefilter
 * that can use the SPATIAL index; the exact distance check runs after it.
 */
const boundingBoxSql = (latitude, longitude, radiusMeters, column) => {
  const lat = Number(latitude);
  const lng = Number(longitude);
  const dLat = Number(radiusMeters) / METERS_PER_DEGREE_LAT;
  const dLng =
    Number(radiusMeters) /
    (METERS_PER_DEGREE_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  const [south, north] = [Math.max(lat - dLat, -90), Math.min(lat + dLat, 90)];
  const [west, east] = [Math.max(lng - dLng, -180), Math.min(lng + dLng, 180)];
  const ring = [
    [south, west],
    [south, east],
    [north, east],
    [north, west],
    [south, west],
  ]
    .map(([a, b]) => `${a} ${b}`)
    .join(", ");
  return `MBRContains(ST_GeomFromText('POLYGON((${ring}))', 4326, 'axis-order=lat-long'), ${column})`;
};

const toPointFn = (latitude, longitude) =>
  fn(
    "ST_GeomFromText",
    `POINT(${Number(latitude)} ${Number(longitude)})`,
    4326,
    "axis-order=lat-long",
  );

const PLACE_ATTRIBUTES = [
  "id",
  "uuid",
  "googlePlaceId",
  "name",
  "formattedAddress",
  "area",
  "city",
  "district",
  "state",
  "pincode",
  "latitude",
  "longitude",
];

const findPlaceByUuid = (uuid, { transaction } = {}) =>
  Place.findOne({ where: { uuid }, attributes: PLACE_ATTRIBUTES, transaction });

const findPlacesByUuids = (uuids, { transaction } = {}) =>
  Place.findAll({ where: { uuid: uuids }, attributes: ["id", "uuid"], transaction });

const findPlaceByGoogleId = (googlePlaceId) =>
  Place.findOne({ where: { googlePlaceId }, attributes: PLACE_ATTRIBUTES });

// Insert or refresh by Google place ID; location is rebuilt from lat/lng every time
const upsertPlace = async (details) => {
  const values = {
    ...details,
    location: toPointFn(details.latitude, details.longitude),
    detailsFetchedAt: new Date(),
  };
  const existing = await findPlaceByGoogleId(details.googlePlaceId);
  if (existing) {
    await Place.update(values, { where: { id: existing.id } });
  } else {
    await Place.create(values);
  }
  return findPlaceByGoogleId(details.googlePlaceId);
};

// Places whose name / area / city / district match a FULLTEXT boolean query
const PLACE_SEARCH_LIMIT = 500;
const findPlaceIdsByText = async (booleanQuery) =>
  (
    await Place.findAll({
      where: literal(
        "MATCH(`Place`.`name`, `Place`.`area`, `Place`.`city`, `Place`.`district`) AGAINST(? IN BOOLEAN MODE)",
      ),
      replacements: [booleanQuery],
      attributes: ["id"],
      limit: PLACE_SEARCH_LIMIT,
      raw: true,
    })
  ).map((row) => row.id);

module.exports = {
  findPlaceIdsByText,
  boundingBoxSql,
  toPointFn,
  PLACE_ATTRIBUTES,
  findPlaceByUuid,
  findPlacesByUuids,
  findPlaceByGoogleId,
  upsertPlace,
};
