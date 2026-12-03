const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  // Either a selected master rule (ruleId) or a custom rule (title + description)
  const TournamentRule = sequelize.define(
    "TournamentRule",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      ruleId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "rules", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      title: { type: DataTypes.STRING(150), allowNull: true },
      description: { type: DataTypes.TEXT, allowNull: true },
      sortOrder: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "tournament_rules",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_tournament_rules_rule_id", fields: ["rule_id"] },
        {
          name: "uq_tournament_rules_tournament_id_rule_id",
          unique: true,
          fields: ["tournament_id", "rule_id"],
        },
        { name: "uq_tournament_rules_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  TournamentRule.associate = (models) => {
    TournamentRule.belongsTo(models.Rule, { foreignKey: "ruleId", as: "rule" });
  };

  return TournamentRule;
};
