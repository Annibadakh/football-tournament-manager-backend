const { DataTypes } = require("sequelize");
const { CMS_KIND } = require("../constants/cms.constants");
const { ENTITY_TYPE } = require("../constants/common.constants");

module.exports = (sequelize) => {
  const CmsItem = sequelize.define(
    "CmsItem",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      kind: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(CMS_KIND)] },
      },
      title: { type: DataTypes.STRING(120), allowNull: false },
      body: { type: DataTypes.STRING(500), allowNull: true },
      imageKey: { type: DataTypes.STRING(255), allowNull: true },
      ctaLabel: { type: DataTypes.STRING(40), allowNull: true },
      targetType: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        validate: { isIn: [Object.values(ENTITY_TYPE)] },
      },
      targetUuid: { type: DataTypes.STRING(160), allowNull: true },
      externalUrl: { type: DataTypes.STRING(500), allowNull: true },
      advertiser: { type: DataTypes.STRING(120), allowNull: true },
      startsAt: { type: DataTypes.DATE, allowNull: false },
      endsAt: { type: DataTypes.DATE, allowNull: true },
      sortOrder: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      createdBy: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      updatedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "cms_items",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_cms_items_created_by", fields: ["created_by"] },
        { name: "idx_cms_items_serving", fields: ["kind", "is_active", "starts_at"] },
        { name: "uq_cms_items_uuid", unique: true, fields: ["uuid"] },
      ],
      paranoid: true,
    },
  );

  CmsItem.associate = (models) => {
    CmsItem.hasMany(models.CmsItemTarget, { foreignKey: "itemId", as: "targets" });
    CmsItem.hasMany(models.CmsDailyStat, { foreignKey: "itemId", as: "stats" });
    CmsItem.belongsTo(models.User, { foreignKey: "createdBy", as: "creator" });
  };

  return CmsItem;
};
