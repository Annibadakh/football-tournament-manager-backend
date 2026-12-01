"use strict";

const TABLE_OPTIONS = { charset: "utf8mb4", collate: "utf8mb4_0900_ai_ci" };

const foreignKey = (table, field, refTable, onDelete = "CASCADE") => ({
  fields: [field],
  type: "foreign key",
  name: `fk_${table}_${field}`,
  references: { table: refTable, field: "id" },
  onDelete,
});

module.exports = {
  async up(queryInterface, Sequelize) {
    // Posters, announcements and sponsored cards on the home page
    await queryInterface.createTable(
      "cms_items",
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        uuid: { type: Sequelize.CHAR(36), allowNull: false },
        kind: { type: Sequelize.TINYINT.UNSIGNED, allowNull: false },
        title: { type: Sequelize.STRING(120), allowNull: false },
        body: { type: Sequelize.STRING(500), allowNull: true },
        image_key: { type: Sequelize.STRING(255), allowNull: true },
        cta_label: { type: Sequelize.STRING(40), allowNull: true },
        // Link: a Maidaan page (type + uuid/slug) or an external https URL, or none
        target_type: { type: Sequelize.TINYINT.UNSIGNED, allowNull: true },
        target_uuid: { type: Sequelize.STRING(160), allowNull: true },
        external_url: { type: Sequelize.STRING(500), allowNull: true },
        advertiser: { type: Sequelize.STRING(120), allowNull: true },
        starts_at: { type: Sequelize.DATE, allowNull: false },
        ends_at: { type: Sequelize.DATE, allowNull: true },
        sort_order: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
        is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        created_by: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        updated_by: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false },
        updated_at: { type: Sequelize.DATE, allowNull: false },
        deleted_at: { type: Sequelize.DATE, allowNull: true },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex("cms_items", ["uuid"], {
      unique: true,
      name: "uq_cms_items_uuid",
    });
    // Serving: active items of a kind whose window includes now
    await queryInterface.addIndex("cms_items", ["kind", "is_active", "starts_at"], {
      name: "idx_cms_items_serving",
    });
    await queryInterface.addConstraint(
      "cms_items",
      foreignKey("cms_items", "created_by", "users", "SET NULL"),
    );

    // Where an item shows: states / districts / cities (none = all India)
    await queryInterface.createTable(
      "cms_item_targets",
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        item_id: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        scope: { type: Sequelize.TINYINT.UNSIGNED, allowNull: false },
        name: { type: Sequelize.STRING(150), allowNull: false },
        place_id: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false },
        updated_at: { type: Sequelize.DATE, allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex("cms_item_targets", ["item_id"], {
      name: "idx_cms_item_targets_item",
    });
    await queryInterface.addConstraint(
      "cms_item_targets",
      foreignKey("cms_item_targets", "item_id", "cms_items"),
    );
    await queryInterface.addConstraint(
      "cms_item_targets",
      foreignKey("cms_item_targets", "place_id", "places", "SET NULL"),
    );

    // Ad reporting: one row per item per day (India time); no personal data
    await queryInterface.createTable(
      "cms_daily_stats",
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        item_id: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        day: { type: Sequelize.DATEONLY, allowNull: false },
        impressions: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        clicks: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        created_at: { type: Sequelize.DATE, allowNull: false },
        updated_at: { type: Sequelize.DATE, allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex("cms_daily_stats", ["item_id", "day"], {
      unique: true,
      name: "uq_cms_daily_stats_item_day",
    });
    await queryInterface.addConstraint(
      "cms_daily_stats",
      foreignKey("cms_daily_stats", "item_id", "cms_items"),
    );

    // Feed: "recently completed" and "upcoming" scan tournaments by status + dates
    await queryInterface.addIndex("tournaments", ["status", "end_date"], {
      name: "idx_tournaments_status_end_date",
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex("tournaments", "idx_tournaments_status_end_date");
    await queryInterface.dropTable("cms_daily_stats");
    await queryInterface.dropTable("cms_item_targets");
    await queryInterface.dropTable("cms_items");
  },
};
