const { DataTypes } = require("sequelize");
const { AWARD_TYPE } = require("../constants/award.constants");

module.exports = (sequelize) => {
  const Award = sequelize.define(
    "Award",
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
      type: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(AWARD_TYPE)] },
      },
      title: { type: DataTypes.STRING(80), allowNull: false },
      teamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "teams", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      value: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: true },
      isAutomatic: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "awards",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "idx_awards_team", fields: ["team_id"] },
        { name: "idx_awards_tournament", fields: ["tournament_id"] },
        { name: "idx_awards_user", fields: ["user_id"] },
        { name: "uq_awards_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  Award.associate = (models) => {
    Award.belongsTo(models.Tournament, { foreignKey: "tournamentId", as: "tournament" });
    Award.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
    Award.belongsTo(models.User, { foreignKey: "userId", as: "player" });
  };

  return Award;
};
