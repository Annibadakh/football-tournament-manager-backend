const { DataTypes } = require("sequelize");
const {
  DECIDED_BY,
  MATCH_PERIOD,
  MATCH_SLOT,
  MATCH_STAGE,
  MATCH_STATUS,
} = require("../constants/match.constants");

const tinyEnum = (values, { allowNull = false, defaultValue } = {}) => ({
  type: DataTypes.TINYINT.UNSIGNED,
  allowNull,
  ...(defaultValue !== undefined && { defaultValue }),
  validate: { isIn: [Object.values(values)] },
});

module.exports = (sequelize) => {
  const Match = sequelize.define(
    "Match",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      stage: tinyEnum(MATCH_STAGE),
      groupId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "tournament_groups", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      roundNumber: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      roundName: { type: DataTypes.STRING(40), allowNull: true },
      matchNumber: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
      homeTeamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      awayTeamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      homePlaceholder: { type: DataTypes.STRING(60), allowNull: true },
      awayPlaceholder: { type: DataTypes.STRING(60), allowNull: true },
      nextMatchId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "matches", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      nextMatchSlot: tinyEnum(MATCH_SLOT, { allowNull: true }),
      homeSeed: { type: DataTypes.STRING(10), allowNull: true },
      awaySeed: { type: DataTypes.STRING(10), allowNull: true },
      isThirdPlace: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      groundId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "tournament_grounds", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      scheduledAt: { type: DataTypes.DATE, allowNull: true },
      status: tinyEnum(MATCH_STATUS),
      period: tinyEnum(MATCH_PERIOD, { defaultValue: MATCH_PERIOD.NOT_STARTED }),
      periodStartedAt: { type: DataTypes.DATE, allowNull: true },
      homeScore: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      awayScore: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      decidedBy: tinyEnum(DECIDED_BY, { allowNull: true }),
      winnerTeamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      potmUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      startedAt: { type: DataTypes.DATE, allowNull: true },
      endedAt: { type: DataTypes.DATE, allowNull: true },
      declaredBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      // Bumped on every change so live pages can poll cheaply
      version: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "matches",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_matches_group_id", fields: ["group_id"] },
        { name: "fk_matches_next_match_id", fields: ["next_match_id"] },
        { name: "fk_matches_potm_user_id", fields: ["potm_user_id"] },
        { name: "fk_matches_winner_team_id", fields: ["winner_team_id"] },
        { name: "idx_matches_away_team", fields: ["away_team_id"] },
        { name: "idx_matches_ground_scheduled", fields: ["ground_id", "scheduled_at"] },
        { name: "idx_matches_home_team", fields: ["home_team_id"] },
        { name: "idx_matches_tournament_scheduled", fields: ["tournament_id", "scheduled_at"] },
        { name: "idx_matches_tournament_status", fields: ["tournament_id", "status"] },
        {
          name: "uq_matches_tournament_number",
          unique: true,
          fields: ["tournament_id", "match_number"],
        },
        { name: "uq_matches_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  Match.associate = (models) => {
    Match.belongsTo(models.Tournament, { foreignKey: "tournamentId", as: "tournament" });
    Match.belongsTo(models.TournamentGroup, { foreignKey: "groupId", as: "group" });
    Match.belongsTo(models.Team, { foreignKey: "homeTeamId", as: "homeTeam" });
    Match.belongsTo(models.Team, { foreignKey: "awayTeamId", as: "awayTeam" });
    Match.belongsTo(models.Team, { foreignKey: "winnerTeamId", as: "winnerTeam" });
    Match.belongsTo(models.TournamentGround, { foreignKey: "groundId", as: "ground" });
    Match.belongsTo(models.Match, { foreignKey: "nextMatchId", as: "nextMatch" });
    Match.belongsTo(models.User, { foreignKey: "potmUserId", as: "potm" });
  };

  return Match;
};
