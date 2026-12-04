const { DataTypes } = require("sequelize");

// "Remember this device" after a second login step; only the token hash is stored
module.exports = (sequelize) =>
  sequelize.define(
    "TrustedDevice",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      tokenHash: { type: DataTypes.CHAR(64), allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      lastUsedAt: { type: DataTypes.DATE, allowNull: true },
      platform: { type: DataTypes.STRING(10), allowNull: false },
      userAgent: { type: DataTypes.STRING(255), allowNull: true },
    },
    {
      tableName: "trusted_devices",
      indexes: [
        { name: "uq_trusted_devices_token_hash", unique: true, fields: ["token_hash"] },
        { name: "idx_trusted_devices_user_id", fields: ["user_id"] },
        { name: "idx_trusted_devices_expires_at", fields: ["expires_at"] },
      ],
      updatedAt: false,
    },
  );
