const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const TournamentGroup = sequelize.define(
    "TournamentGroup",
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
      name: { type: DataTypes.STRING(20), allowNull: false },
      sortOrder: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "tournament_groups",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        {
          name: "uq_tournament_groups_tournament_name",
          unique: true,
          fields: ["tournament_id", "name"],
        },
        { name: "uq_tournament_groups_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  TournamentGroup.associate = (models) => {
    TournamentGroup.hasMany(models.GroupTeam, { foreignKey: "groupId", as: "groupTeams" });
  };

  return TournamentGroup;
};
