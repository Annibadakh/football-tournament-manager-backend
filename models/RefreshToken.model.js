const { DataTypes } = require("sequelize");

module.exports = (sequelize) =>
  sequelize.define(
    "RefreshToken",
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
      // All tokens rotated from the same login share a family, so reuse can revoke them together
      familyId: { type: DataTypes.UUID, allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      revokedAt: { type: DataTypes.DATE, allowNull: true },
      replacedById: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      platform: { type: DataTypes.STRING(10), allowNull: false },
      userAgent: { type: DataTypes.STRING(255), allowNull: true },
      ipAddress: { type: DataTypes.STRING(45), allowNull: true },
    },
    {
      tableName: "refresh_tokens",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "idx_refresh_tokens_family_id", fields: ["family_id"] },
        { name: "idx_refresh_tokens_user_id_revoked_at", fields: ["user_id", "revoked_at"] },
        { name: "uq_refresh_tokens_token_hash", unique: true, fields: ["token_hash"] },
      ],
      updatedAt: false,
    },
  );
