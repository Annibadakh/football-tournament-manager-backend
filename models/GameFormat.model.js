const { DataTypes } = require("sequelize");

module.exports = (sequelize) =>
  sequelize.define(
    "GameFormat",
    {
      id: { type: DataTypes.TINYINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      code: { type: DataTypes.STRING(20), allowNull: false },
      name: { type: DataTypes.STRING(50), allowNull: false },
      playersPerSide: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      defaultMinSquad: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      defaultMaxSquad: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      sortOrder: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    },
    {
      tableName: "game_formats",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [{ name: "uq_game_formats_code", unique: true, fields: ["code"] }],
    },
  );
