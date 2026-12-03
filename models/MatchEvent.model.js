const { DataTypes } = require("sequelize");
const { MATCH_EVENT_TYPE, MATCH_PERIOD } = require("../constants/match.constants");

module.exports = (sequelize) => {
  const MatchEvent = sequelize.define(
    "MatchEvent",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      matchId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "matches", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      type: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(MATCH_EVENT_TYPE)] },
      },
      teamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      playerUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      assistUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      minute: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: true },
      period: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(MATCH_PERIOD)] },
      },
      isSecondYellow: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      isReverted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "match_events",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_match_events_assist_user_id", fields: ["assist_user_id"] },
        { name: "fk_match_events_player_user_id", fields: ["player_user_id"] },
        { name: "fk_match_events_team_id", fields: ["team_id"] },
        { name: "idx_match_events_match", fields: ["match_id", "is_reverted"] },
        {
          name: "idx_match_events_tournament_type_player",
          fields: ["tournament_id", "type", "player_user_id"],
        },
        { name: "uq_match_events_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  MatchEvent.associate = (models) => {
    MatchEvent.belongsTo(models.Match, { foreignKey: "matchId", as: "match" });
    MatchEvent.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
    MatchEvent.belongsTo(models.User, { foreignKey: "playerUserId", as: "player" });
    MatchEvent.belongsTo(models.User, { foreignKey: "assistUserId", as: "assist" });
  };

  return MatchEvent;
};
