const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const CmsDailyStat = sequelize.define(
    "CmsDailyStat",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      itemId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "cms_items", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      day: { type: DataTypes.DATEONLY, allowNull: false },
      impressions: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      clicks: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "cms_daily_stats",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [{ name: "uq_cms_daily_stats_item_day", unique: true, fields: ["item_id", "day"] }],
    },
  );

  CmsDailyStat.associate = (models) => {
    CmsDailyStat.belongsTo(models.CmsItem, { foreignKey: "itemId", as: "item" });
  };

  return CmsDailyStat;
};
