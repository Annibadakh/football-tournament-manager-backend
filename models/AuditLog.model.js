const { DataTypes } = require("sequelize");
const { AUDIT_ACTION, AUDIT_ENTITY } = require("../constants/audit.constants");

// Append-only record of admin and organizer actions (who did what, when)
module.exports = (sequelize) => {
  const AuditLog = sequelize.define(
    "AuditLog",
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      actorUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      action: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(AUDIT_ACTION)] },
      },
      entityType: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(AUDIT_ENTITY)] },
      },
      entityUuid: { type: DataTypes.CHAR(36), allowNull: true },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "tournaments", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      summary: { type: DataTypes.STRING(255), allowNull: false },
      details: { type: DataTypes.JSON, allowNull: true },
      requestId: { type: DataTypes.STRING(64), allowNull: true },
      ipAddress: { type: DataTypes.STRING(45), allowNull: true },
    },
    {
      tableName: "audit_logs",
      indexes: [
        { name: "idx_audit_logs_created_at", fields: ["created_at"] },
        {
          name: "idx_audit_logs_actor_user_id_created_at",
          fields: ["actor_user_id", "created_at"],
        },
        { name: "idx_audit_logs_action_created_at", fields: ["action", "created_at"] },
        {
          name: "idx_audit_logs_tournament_id_created_at",
          fields: ["tournament_id", "created_at"],
        },
      ],
      updatedAt: false,
    },
  );

  AuditLog.associate = (models) => {
    AuditLog.belongsTo(models.User, { foreignKey: "actorUserId", as: "actor" });
    AuditLog.belongsTo(models.Tournament, { foreignKey: "tournamentId", as: "tournament" });
  };

  return AuditLog;
};
