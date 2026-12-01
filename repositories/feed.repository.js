// Home feed queries: tournaments by status near a point (spatial index) and top players
const { Op, QueryTypes, col, fn, literal, where: sqlWhere } = require("sequelize");
const { Award, GameFormat, Place, Team, Tournament, sequelize } = require("../models");
const { PLACE_ATTRIBUTES, boundingBoxSql, toPointFn } = require("./place.repository");
const { escapeLike } = require("../utils/sql");
const { AWARD_TYPE } = require("../constants/award.constants");
const { MATCH_EVENT_TYPE, MATCH_STATUS } = require("../constants/match.constants");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { MEMBER_STATUS } = require("../constants/team.constants");

const FEED_ATTRIBUTES = [
  "id",
  "uuid",
  "slug",
  "name",
  "status",
  "logoKey",
  "bannerKey",
  "startDate",
  "endDate",
  "registrationDeadline",
  "entryFee",
  "maxTeams",
];

const LIVE_MATCHES_SQL = `(SELECT COUNT(*) FROM matches AS live_m WHERE live_m.tournament_id = \`Tournament\`.\`id\` AND live_m.status = ${MATCH_STATUS.LIVE})`;

/**
 * Feed tournaments. near = { latitude, longitude, radiusMeters } limits to venues within the
 * radius (rectangle on the SPATIAL index first) and adds distanceMeters; order is an array of
 * "live" | "distance" | ["startDate"|"endDate", "ASC"|"DESC"] steps.
 */
const findFeedTournaments = ({ statuses, near, endedOnOrAfter, order, limit }) => {
  const conditions = [{ status: statuses }];
  if (endedOnOrAfter) conditions.push({ endDate: { [Op.gte]: endedOnOrAfter } });
  const attributes = [...FEED_ATTRIBUTES, [literal(LIVE_MATCHES_SQL), "liveMatchCount"]];
  let distance = null;
  if (near) {
    distance = fn(
      "ST_Distance_Sphere",
      col("venue.location"),
      toPointFn(near.latitude, near.longitude),
    );
    attributes.push([distance, "distanceMeters"]);
    conditions.push(
      literal(
        boundingBoxSql(near.latitude, near.longitude, near.radiusMeters, "`venue`.`location`"),
      ),
    );
    conditions.push(sqlWhere(distance, { [Op.lte]: near.radiusMeters }));
  }
  const orderBy = order
    .map((step) => {
      if (step === "live") return [literal("liveMatchCount"), "DESC"];
      if (step === "distance") return distance ? [literal("distanceMeters"), "ASC"] : null;
      return step;
    })
    .filter(Boolean);
  return Tournament.findAll({
    where: { [Op.and]: conditions },
    attributes,
    include: [
      { model: Place, as: "city", attributes: ["id", "uuid", "name", "city", "district", "state"] },
      {
        model: Place,
        as: "venue",
        attributes: ["id", "uuid", "name", "area", "city"],
        required: Boolean(near),
      },
      { model: GameFormat, as: "gameFormat", attributes: ["id", "name"] },
    ],
    order: [...orderBy, ["id", "DESC"]],
    limit,
    subQuery: false,
  });
};

// Champion team names per tournament (ties share the title)
const findChampions = async (tournamentIds) =>
  tournamentIds.length
    ? Award.findAll({
        where: { tournamentId: tournamentIds, type: AWARD_TYPE.CHAMPION },
        include: [{ model: Team, as: "team", attributes: ["uuid", "name", "shortName"] }],
        attributes: ["tournamentId"],
      })
    : [];

// The stored place nearest to a GPS point (gives city / district / state without calling Google)
const findNearestPlace = async ({ latitude, longitude, radiusMeters }) => {
  const distance = fn("ST_Distance_Sphere", col("location"), toPointFn(latitude, longitude));
  return Place.findOne({
    attributes: [...PLACE_ATTRIBUTES, [distance, "distanceMeters"]],
    where: {
      [Op.and]: [
        literal(boundingBoxSql(latitude, longitude, radiusMeters, "`Place`.`location`")),
        sqlWhere(distance, { [Op.lte]: radiusMeters }),
        { city: { [Op.ne]: null } },
      ],
    },
    order: [[literal("distanceMeters"), "ASC"]],
  });
};

/**
 * Verified players with the best recent record (completed matches since `since`):
 * goals, assists (own goals don't count), Player of the Match and appearances, weighted by
 * `weights`. near limits to players whose profile city is within the radius.
 */
const findTopPlayers = ({ since, near, weights, limit }) => {
  const nearJoin = near
    ? `JOIN places AS p ON p.id = u.city_place_id
         AND ${boundingBoxSql(near.latitude, near.longitude, near.radiusMeters, "p.location")}
         AND ST_Distance_Sphere(p.location, ST_GeomFromText('POINT(${Number(near.latitude)} ${Number(near.longitude)})', 4326, 'axis-order=lat-long')) <= ${Number(near.radiusMeters)}`
    : "";
  const finished = `m.status = ${MATCH_STATUS.COMPLETED} AND m.ended_at >= :since`;
  return sequelize.query(
    `SELECT u.uuid AS uuid, u.full_name AS fullName, u.photo_key AS photoKey, u.city_place_id AS cityPlaceId,
            SUM(s.goals) AS goals, SUM(s.assists) AS assists, SUM(s.potm) AS potm, SUM(s.apps) AS apps,
            SUM(s.goals) * :goal + SUM(s.assists) * :assist + SUM(s.potm) * :potmWeight + SUM(s.apps) * :app AS score
       FROM (
         SELECT e.player_user_id AS user_id, COUNT(*) AS goals, 0 AS assists, 0 AS potm, 0 AS apps
           FROM match_events e JOIN matches m ON m.id = e.match_id
          WHERE e.type = ${MATCH_EVENT_TYPE.GOAL} AND e.is_reverted = 0 AND ${finished}
          GROUP BY e.player_user_id
         UNION ALL
         SELECT e.assist_user_id, 0, COUNT(*), 0, 0
           FROM match_events e JOIN matches m ON m.id = e.match_id
          WHERE e.type = ${MATCH_EVENT_TYPE.GOAL} AND e.is_reverted = 0 AND e.assist_user_id IS NOT NULL AND ${finished}
          GROUP BY e.assist_user_id
         UNION ALL
         SELECT m.potm_user_id, 0, 0, COUNT(*), 0
           FROM matches m WHERE m.potm_user_id IS NOT NULL AND ${finished}
          GROUP BY m.potm_user_id
         UNION ALL
         SELECT tm.user_id, 0, 0, 0, COUNT(*)
           FROM team_members tm JOIN matches m ON (m.home_team_id = tm.team_id OR m.away_team_id = tm.team_id)
          WHERE tm.status = ${MEMBER_STATUS.ACTIVE} AND ${finished}
          GROUP BY tm.user_id
       ) AS s
       JOIN users u ON u.id = s.user_id AND u.account_status = ${ACCOUNT_STATUS.VERIFIED}
       ${nearJoin}
      GROUP BY u.id
      ORDER BY score DESC, goals DESC, u.full_name ASC
      LIMIT :limit`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        since,
        limit,
        goal: weights.GOAL,
        assist: weights.ASSIST,
        potmWeight: weights.POTM,
        app: weights.APPEARANCE,
      },
    },
  );
};

// Cities that have public tournaments (the home page's city chooser; no Google calls)
const findTournamentCities = ({ statuses, search, limit }) =>
  sequelize.query(
    `SELECT p.uuid AS id, COALESCE(p.city, p.name) AS name, p.district, p.state, COUNT(*) AS tournaments
       FROM tournaments t JOIN places p ON p.id = t.city_place_id
      WHERE t.status IN (:statuses) AND t.deleted_at IS NULL
        ${search ? "AND (p.city LIKE :search OR p.name LIKE :search OR p.district LIKE :search)" : ""}
      GROUP BY p.id
      ORDER BY tournaments DESC, name ASC
      LIMIT :limit`,
    {
      type: QueryTypes.SELECT,
      replacements: { statuses, search: search ? `${escapeLike(search)}%` : null, limit },
    },
  );

const findPlacesByIds = (ids) =>
  ids.length
    ? Place.findAll({ where: { id: ids }, attributes: ["id", "uuid", "name", "city"] })
    : [];

module.exports = {
  findFeedTournaments,
  findChampions,
  findNearestPlace,
  findTopPlayers,
  findPlacesByIds,
  findTournamentCities,
};
