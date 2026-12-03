const { DataTypes } = require("sequelize");
const { CMS_TARGET_SCOPE } = require("../constants/cms.constants");

module.exports = (sequelize) => {
  const CmsItemTarget = sequelize.define(
    "CmsItemTarget",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      itemId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "cms_items", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      scope: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(CMS_TARGET_SCOPE)] },
      },
      name: { type: DataTypes.STRING(150), allowNull: false },
      placeId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "places", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
    },
    {
      tableName: "cms_item_targets",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_cms_item_targets_place_id", fields: ["place_id"] },
        { name: "idx_cms_item_targets_item", fields: ["item_id"] },
      ],
    },
  );

  CmsItemTarget.associate = (models) => {
    CmsItemTarget.belongsTo(models.CmsItem, { foreignKey: "itemId", as: "item" });
    CmsItemTarget.belongsTo(models.Place, { foreignKey: "placeId", as: "place" });
  };

  return CmsItemTarget;
};
