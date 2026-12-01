"use strict";

const TABLE_OPTIONS = { charset: "utf8mb4", collate: "utf8mb4_0900_ai_ci" };

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "notifications",
      {
        id: { type: Sequelize.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
        uuid: { type: Sequelize.CHAR(36), allowNull: false },
        user_id: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        type: { type: Sequelize.TINYINT.UNSIGNED, allowNull: false },
        title: { type: Sequelize.STRING(150), allowNull: false },
        body: { type: Sequelize.STRING(500), allowNull: true },
        // App path to open, e.g. /matches/<uuid>
        link: { type: Sequelize.STRING(255), allowNull: true },
        data: { type: Sequelize.JSON, allowNull: true },
        read_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false },
        updated_at: { type: Sequelize.DATE, allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex("notifications", ["uuid"], {
      unique: true,
      name: "uq_notifications_uuid",
    });
    // Covers "my notifications, newest first" and "my unread count"
    await queryInterface.addIndex("notifications", ["user_id", "read_at", "id"], {
      name: "idx_notifications_user_read",
    });
    await queryInterface.addIndex("notifications", ["created_at"], {
      name: "idx_notifications_created",
    });
    await queryInterface.addConstraint("notifications", {
      fields: ["user_id"],
      type: "foreign key",
      name: "fk_notifications_user_id",
      references: { table: "users", field: "id" },
      onDelete: "CASCADE",
    });

    // Optional email groups (security and invite emails are always sent)
    const flag = { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true };
    await queryInterface.addColumn("users", "email_match_updates", flag);
    await queryInterface.addColumn("users", "email_team_updates", flag);
    await queryInterface.addColumn("users", "email_award_updates", flag);
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("users", "email_award_updates");
    await queryInterface.removeColumn("users", "email_team_updates");
    await queryInterface.removeColumn("users", "email_match_updates");
    await queryInterface.dropTable("notifications");
  },
};
