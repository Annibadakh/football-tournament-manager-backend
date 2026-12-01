const { escapeLike } = require("../utils/sql");
const { Op, col, fn, literal, where: sqlWhere } = require("sequelize");
const {
  AgeGroup,
  GameFormat,
  GenderCategory,
  Place,
  Tournament,
  TournamentGround,
  User,
} = require("../models");
const {
  PLACE_ATTRIBUTES,
  boundingBoxSql,
  findPlaceIdsByText,
  toPointFn,
} = require("./place.repository");
const { toFulltextQuery } = require("../utils/search");

const CATEGORY_ATTRIBUTES = ["id", "code", "name"];

const DETAIL_INCLUDES = [
  { model: User, as: "organizer", attributes: ["id", "uuid", "fullName", "photoKey"] },
  { model: Place, as: "city", attributes: PLACE_ATTRIBUTES },
  { model: Place, as: "venue", attributes: PLACE_ATTRIBUTES },
  { model: GameFormat, as: "gameFormat", attributes: [...CATEGORY_ATTRIBUTES, "playersPerSide"] },
  { model: AgeGroup, as: "ageGroup", attributes: CATEGORY_ATTRIBUTES },
  { model: GenderCategory, as: "genderCategory", attributes: CATEGORY_ATTRIBUTES },
];

const findTournamentByUuidOrSlug = (identifier, { transaction, withDetails = true } = {}) =>
  Tournament.findOne({
    where: { [Op.or]: [{ uuid: identifier }, { slug: identifier }] },
    include: withDetails ? DETAIL_INCLUDES : [],
    transaction,
  });

const findTournamentById = (id, { transaction } = {}) =>
  Tournament.findByPk(id, { include: DETAIL_INCLUDES, transaction });

const createTournament = (data, { transaction } = {}) => Tournament.create(data, { transaction });

const updateTournament = (tournament, changes, { transaction } = {}) =>
  tournament.update(changes, { transaction });

const isSlugTaken = async (slug) =>
  (await Tournament.count({ where: { slug }, paranoid: false })) > 0;

const SEARCH_ID_LIMIT = 2000;

/**
 * Name, venue, area, city or district match the search words. Uses the FULLTEXT indexes on
 * tournaments.name and places (no table scan); text too short for them falls back to a
 * name-prefix match, which can use the leading characters only.
 */
const buildSearchCondition = async (search) => {
  const query = toFulltextQuery(search);
  if (!query) return { name: { [Op.like]: `${escapeLike(search.trim())}%` } };
  const [byName, placeIds] = await Promise.all([
    Tournament.findAll({
      where: literal("MATCH(`Tournament`.`name`) AGAINST(? IN BOOLEAN MODE)"),
      replacements: [query],
      attributes: ["id"],
      limit: SEARCH_ID_LIMIT,
      raw: true,
    }),
    findPlaceIdsByText(query),
  ]);
  return {
    [Op.or]: [
      { id: byName.map((row) => row.id) },
      ...(placeIds.length ? [{ venuePlaceId: placeIds }, { cityPlaceId: placeIds }] : []),
    ],
  };
};

/**
 * Paged tournament list used by the public listing and dashboards.
 * near = { latitude, longitude, radiusMeters } adds a distance filter on the venue and a `distanceMeters` column.
 */
const findTournamentsPage = async ({ filters, search, near, limit, offset, order }) => {
  const conditions = [filters];
  if (search) conditions.push(await buildSearchCondition(search));

  const attributes = { include: [] };
  if (near) {
    const distance = fn(
      "ST_Distance_Sphere",
      col("venue.location"),
      toPointFn(near.latitude, near.longitude),
    );
    attributes.include.push([distance, "distanceMeters"]);
    // Index-friendly rectangle first, then the exact radius
    conditions.push(
      literal(
        boundingBoxSql(near.latitude, near.longitude, near.radiusMeters, "`venue`.`location`"),
      ),
    );
    conditions.push(sqlWhere(distance, { [Op.lte]: near.radiusMeters }));
  }
  const where = { [Op.and]: conditions };

  // The count only joins what the filters need (the venue for "near me"), not the 6 includes
  const [count, rows] = await Promise.all([
    Tournament.count({
      where,
      include: near ? [{ model: Place, as: "venue", attributes: [], required: true }] : [],
      distinct: true,
      col: "id",
    }),
    Tournament.findAll({
      where,
      attributes,
      include: DETAIL_INCLUDES,
      limit,
      offset,
      order: near && !order ? [[col("distanceMeters"), "ASC"]] : order,
      subQuery: false,
    }),
  ]);
  return { rows, count };
};

const findGrounds = (tournamentId, { transaction } = {}) =>
  TournamentGround.findAll({
    where: { tournamentId },
    include: [{ model: Place, as: "place", attributes: PLACE_ATTRIBUTES }],
    order: [["sortOrder", "ASC"]],
    transaction,
  });

// Keeps existing ground rows (matches will reference them in Phase 5), adds new ones, removes missing ones
const syncGrounds = async (tournamentId, grounds, { transaction }) => {
  const existing = await TournamentGround.findAll({ where: { tournamentId }, transaction });
  const keptUuids = grounds.filter((ground) => ground.uuid).map((ground) => ground.uuid);
  const toDelete = existing
    .filter((ground) => !keptUuids.includes(ground.uuid))
    .map((ground) => ground.id);
  if (toDelete.length) await TournamentGround.destroy({ where: { id: toDelete }, transaction });

  // Temporarily rename kept rows so swapping names between grounds can't hit the unique index
  for (const ground of existing.filter((row) => keptUuids.includes(row.uuid))) {
    await ground.update({ name: `~${ground.uuid}` }, { transaction });
  }

  for (const [index, ground] of grounds.entries()) {
    const values = { name: ground.name, placeId: ground.placeId, sortOrder: index + 1 };
    if (ground.uuid)
      await TournamentGround.update(values, {
        where: { uuid: ground.uuid, tournamentId },
        transaction,
      });
    else await TournamentGround.create({ ...values, tournamentId }, { transaction });
  }
};

module.exports = {
  findTournamentByUuidOrSlug,
  findTournamentById,
  createTournament,
  updateTournament,
  isSlugTaken,
  findTournamentsPage,
  findGrounds,
  syncGrounds,
};
