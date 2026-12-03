const { DataTypes } = require("sequelize");
const { RULE_CATEGORY } = require("../constants/rule.constants");

module.exports = (sequelize) =>
  sequelize.define(
    "Rule",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      title: { type: DataTypes.STRING(150), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: false },
      category: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(RULE_CATEGORY)] },
      },
      sortOrder: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0 },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      updatedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "rules",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        {
          name: "idx_rules_is_active_category_sort_order",
          fields: ["is_active", "category", "sort_order"],
        },
        { name: "uq_rules_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );
