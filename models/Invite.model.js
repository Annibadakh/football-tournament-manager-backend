const { DataTypes } = require("sequelize");
const { INVITE_STATUS, INVITE_TYPE } = require("../constants/invite.constants");

module.exports = (sequelize) => {
  const Invite = sequelize.define(
    "Invite",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      tokenHash: { type: DataTypes.CHAR(64), allowNull: false },
      type: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(INVITE_TYPE)] },
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      invitedBy: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: INVITE_STATUS.PENDING,
        validate: { isIn: [Object.values(INVITE_STATUS)] },
      },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      acceptedAt: { type: DataTypes.DATE, allowNull: true },
      // Type-specific context (team, position, ...) added by later phases
      payload: { type: DataTypes.JSON, allowNull: true },
    },
    {
      tableName: "invites",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_invites_invited_by", fields: ["invited_by"] },
        { name: "idx_invites_user_id_type_status", fields: ["user_id", "type", "status"] },
        { name: "uq_invites_token_hash", unique: true, fields: ["token_hash"] },
        { name: "uq_invites_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  Invite.associate = (models) => {
    Invite.belongsTo(models.User, { foreignKey: "userId", as: "user" });
    Invite.belongsTo(models.User, { foreignKey: "invitedBy", as: "inviter" });
  };

  return Invite;
};
