const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const CmsDailyStat = sequelize.define(
    "CmsDailyStat",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      itemId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      day: { type: DataTypes.DATEONLY, allowNull: false },
      impressions: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      clicks: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    },
    { tableName: "cms_daily_stats" },
  );

  CmsDailyStat.associate = (models) => {
    CmsDailyStat.belongsTo(models.CmsItem, { foreignKey: "itemId", as: "item" });
  };

  return CmsDailyStat;
};
