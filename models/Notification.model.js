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
        unique: true,
      },
      userId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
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
    { tableName: "notifications" },
  );

  Notification.associate = (models) => {
    Notification.belongsTo(models.User, { foreignKey: "userId", as: "user" });
  };

  return Notification;
};
