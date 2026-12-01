// Clears cached reads automatically: every create / update / delete of a model that feeds a
// tournament's public pages bumps that tournament's cache version once the transaction commits,
// and any change to a match row also refreshes its live state (cache + Socket.IO push).
// Hooks mean new code paths stay correct without remembering to clear caches by hand.
const { sequelize } = require("../models");
const logger = require("../config/logger");
const cache = require("./cache.service");
const { invalidateLive } = require("./liveState.service");

// Models whose rows appear in standings, bracket, leaders, match lists, awards or live state
const WATCHED = new Set([
  "Tournament",
  "Match",
  "MatchEvent",
  "Team",
  "TournamentGroup",
  "GroupTeam",
  "TournamentGround",
  "Award",
  "Stream",
]);

const tournamentIdOf = (modelName, row) =>
  modelName === "Tournament" ? row.id : (row.tournamentId ?? null);

// Collect per transaction so a big write (e.g. fixture generation) bumps each tournament once
const PENDING = Symbol("pendingCacheInvalidation");

// Awaited by Sequelize (hooks and afterCommit callbacks), so the API answers only after the
// caches are cleared: a read straight after a write never sees the old data
const flush = async ({ tournamentIds, matchUuids }) => {
  try {
    await Promise.all([
      ...[...tournamentIds].map((id) => cache.bumpTournament(id)),
      ...[...matchUuids].map((uuid) => invalidateLive(uuid)),
    ]);
  } catch (err) {
    logger.warn({ err }, "Cache invalidation failed");
  }
};

const schedule = (options, { tournamentId, matchUuid }) => {
  const transaction = options?.transaction;
  const pending = transaction
    ? (transaction[PENDING] ??= { tournamentIds: new Set(), matchUuids: new Set() })
    : { tournamentIds: new Set(), matchUuids: new Set() };
  const isNew = transaction && !pending.tournamentIds.size && !pending.matchUuids.size;
  if (tournamentId) pending.tournamentIds.add(tournamentId);
  if (matchUuid) pending.matchUuids.add(matchUuid);
  if (!transaction) return flush(pending);
  if (isNew) transaction.afterCommit(() => flush(pending));
  return undefined;
};

const onRow = (row, options) => {
  const modelName = row?.constructor?.name;
  if (!WATCHED.has(modelName)) return undefined;
  return schedule(options, {
    tournamentId: tournamentIdOf(modelName, row),
    matchUuid: modelName === "Match" ? row.uuid : null,
  });
};

// Bulk writes: the tournament comes from the WHERE clause (or the created rows). Bulk writes
// without one (e.g. reverting events by id) always come with a change to their match row too.
const onBulk = (options) => {
  if (!WATCHED.has(options?.model?.name)) return undefined;
  // Sequelize may have mapped the WHERE keys to column names already
  const tournamentId = options.where?.tournamentId ?? options.where?.tournament_id;
  return typeof tournamentId === "number" ? schedule(options, { tournamentId }) : undefined;
};

let isRegistered = false;
const registerCacheInvalidation = () => {
  if (isRegistered) return;
  isRegistered = true;
  sequelize.addHook("afterCreate", onRow);
  sequelize.addHook("afterUpdate", onRow);
  sequelize.addHook("afterDestroy", onRow);
  sequelize.addHook("afterBulkCreate", (rows, options) =>
    Promise.all(rows.map((row) => onRow(row, options))),
  );
  sequelize.addHook("afterBulkUpdate", onBulk);
  sequelize.addHook("afterBulkDestroy", onBulk);
};

module.exports = { registerCacheInvalidation, WATCHED };
