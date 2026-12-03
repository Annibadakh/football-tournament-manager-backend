const { DataTypes } = require("sequelize");
const { NOTIFICATION_TYPE } = require("../constants/notification.constants");

module.exports = (sequelize) => {
  const Notification = sequelize.define(
    "Notification",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      type: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(NOTIFICATION_TYPE)] },
      },
      title: { type: DataTypes.STRING(150), allowNull: false },
      body: { type: DataTypes.STRING(500), allowNull: true },
      link: { type: DataTypes.STRING(255), allowNull: true },
      data: { type: DataTypes.JSON, allowNull: true },
      readAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "notifications",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "idx_notifications_created", fields: ["created_at"] },
        { name: "idx_notifications_user_read", fields: ["user_id", "read_at", "id"] },
        { name: "uq_notifications_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  Notification.associate = (models) => {
    Notification.belongsTo(models.User, { foreignKey: "userId", as: "user" });
  };

  return Notification;
};
