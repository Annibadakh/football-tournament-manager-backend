const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const GroupTeam = sequelize.define(
    "GroupTeam",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      groupId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournament_groups", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      teamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "teams", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
    },
    {
      tableName: "group_teams",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_group_teams_team_id", fields: ["team_id"] },
        { name: "idx_group_teams_group", fields: ["group_id"] },
        {
          name: "uq_group_teams_tournament_team",
          unique: true,
          fields: ["tournament_id", "team_id"],
        },
      ],
    },
  );

  GroupTeam.associate = (models) => {
    GroupTeam.belongsTo(models.TournamentGroup, { foreignKey: "groupId", as: "group" });
    GroupTeam.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
  };

  return GroupTeam;
};
