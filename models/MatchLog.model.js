const { DataTypes } = require("sequelize");

// Append-only audit of scorer actions
module.exports = (sequelize) => {
  const MatchLog = sequelize.define(
    "MatchLog",
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      matchId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "matches", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      actorUserId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      action: { type: DataTypes.STRING(30), allowNull: false },
      payload: { type: DataTypes.JSON, allowNull: true },
    },
    {
      tableName: "match_logs",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [{ name: "idx_match_logs_match", fields: ["match_id", "id"] }],
      updatedAt: false,
    },
  );

  MatchLog.associate = (models) => {
    MatchLog.belongsTo(models.User, { foreignKey: "actorUserId", as: "actor" });
  };

  return MatchLog;
};
