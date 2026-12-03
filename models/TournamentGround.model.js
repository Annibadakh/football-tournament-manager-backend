const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const TournamentGround = sequelize.define(
    "TournamentGround",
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
      name: { type: DataTypes.STRING(100), allowNull: false },
      placeId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "places", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      sortOrder: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "tournament_grounds",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_tournament_grounds_place_id", fields: ["place_id"] },
        {
          name: "uq_tournament_grounds_tournament_id_name",
          unique: true,
          fields: ["tournament_id", "name"],
        },
        { name: "uq_tournament_grounds_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  TournamentGround.associate = (models) => {
    TournamentGround.belongsTo(models.Place, { foreignKey: "placeId", as: "place" });
  };

  return TournamentGround;
};
