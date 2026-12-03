const { DataTypes } = require("sequelize");
const { CARD_NOTICE_REASON } = require("../constants/match.constants");

module.exports = (sequelize) => {
  const CardNotice = sequelize.define(
    "CardNotice",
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
      teamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      reason: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(CARD_NOTICE_REASON)] },
      },
      yellowCount: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      sourceMatchId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "matches", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      handledAt: { type: DataTypes.DATE, allowNull: true },
      handledBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "card_notices",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_card_notices_team_id", fields: ["team_id"] },
        { name: "fk_card_notices_user_id", fields: ["user_id"] },
        { name: "idx_card_notices_tournament_open", fields: ["tournament_id", "handled_at"] },
        {
          name: "uq_card_notices_source_user_reason",
          unique: true,
          fields: ["source_match_id", "user_id", "reason"],
        },
        { name: "uq_card_notices_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  CardNotice.associate = (models) => {
    CardNotice.belongsTo(models.User, { foreignKey: "userId", as: "player" });
    CardNotice.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
    CardNotice.belongsTo(models.Match, { foreignKey: "sourceMatchId", as: "sourceMatch" });
  };

  return CardNotice;
};
