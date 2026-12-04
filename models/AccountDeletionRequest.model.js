const { DataTypes } = require("sequelize");
const { DELETION_REQUEST_STATUS } = require("../constants/user.constants");

// A member asks to delete their account; an admin approves (personal data removed) or rejects
module.exports = (sequelize) => {
  const AccountDeletionRequest = sequelize.define(
    "AccountDeletionRequest",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      reason: { type: DataTypes.STRING(500), allowNull: true },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: DELETION_REQUEST_STATUS.PENDING,
        validate: { isIn: [Object.values(DELETION_REQUEST_STATUS)] },
      },
      // Shown on the request list after the account is anonymised
      requesterName: { type: DataTypes.STRING(100), allowNull: false },
      decidedBy: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      decidedAt: { type: DataTypes.DATE, allowNull: true },
      decisionNote: { type: DataTypes.STRING(500), allowNull: true },
    },
    {
      tableName: "account_deletion_requests",
      indexes: [
        { name: "uq_account_deletion_requests_uuid", unique: true, fields: ["uuid"] },
        {
          name: "idx_account_deletion_requests_user_id_status",
          fields: ["user_id", "status"],
        },
        {
          name: "idx_account_deletion_requests_status_created_at",
          fields: ["status", "created_at"],
        },
        { name: "fk_account_deletion_requests_decided_by", fields: ["decided_by"] },
      ],
    },
  );

  AccountDeletionRequest.associate = (models) => {
    AccountDeletionRequest.belongsTo(models.User, { foreignKey: "userId", as: "user" });
    AccountDeletionRequest.belongsTo(models.User, { foreignKey: "decidedBy", as: "decider" });
  };

  return AccountDeletionRequest;
};
