const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const UserPosition = sequelize.define(
    "UserPosition",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      positionId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        references: { model: "positions", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      isPrimary: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    {
      tableName: "user_positions",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "idx_user_positions_position_id", fields: ["position_id"] },
        {
          name: "uq_user_positions_user_id_position_id",
          unique: true,
          fields: ["user_id", "position_id"],
        },
      ],
    },
  );

  UserPosition.associate = (models) => {
    UserPosition.belongsTo(models.User, { foreignKey: "userId", as: "user" });
    UserPosition.belongsTo(models.Position, { foreignKey: "positionId", as: "position" });
  };

  return UserPosition;
};
