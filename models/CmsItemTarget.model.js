const { DataTypes } = require("sequelize");
const { CMS_TARGET_SCOPE } = require("../constants/cms.constants");

module.exports = (sequelize) => {
  const CmsItemTarget = sequelize.define(
    "CmsItemTarget",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      itemId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      scope: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(CMS_TARGET_SCOPE)] },
      },
      name: { type: DataTypes.STRING(150), allowNull: false },
      placeId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    { tableName: "cms_item_targets" },
  );

  CmsItemTarget.associate = (models) => {
    CmsItemTarget.belongsTo(models.CmsItem, { foreignKey: "itemId", as: "item" });
    CmsItemTarget.belongsTo(models.Place, { foreignKey: "placeId", as: "place" });
  };

  return CmsItemTarget;
};
