const { DataTypes } = require("sequelize");
const { TOURNAMENT_FORMAT, TOURNAMENT_STATUS } = require("../constants/tournament.constants");

module.exports = (sequelize) => {
  const Tournament = sequelize.define(
    "Tournament",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      slug: { type: DataTypes.STRING(180), allowNull: false },
      organizerId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      name: { type: DataTypes.STRING(150), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true },
      logoKey: { type: DataTypes.STRING(255), allowNull: true },
      bannerKey: { type: DataTypes.STRING(255), allowNull: true },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: TOURNAMENT_STATUS.DRAFT,
        validate: { isIn: [Object.values(TOURNAMENT_STATUS)] },
      },
      publishedAt: { type: DataTypes.DATE, allowNull: true },
      tournamentFormat: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        validate: { isIn: [Object.values(TOURNAMENT_FORMAT)] },
      },
      gameFormatId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        references: { model: "game_formats", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      ageGroupId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        references: { model: "age_groups", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      genderCategoryId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        references: { model: "gender_categories", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      startDate: { type: DataTypes.DATEONLY, allowNull: true },
      endDate: { type: DataTypes.DATEONLY, allowNull: true },
      registrationDeadline: { type: DataTypes.DATEONLY, allowNull: true },
      entryFee: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
      minTeams: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: true },
      maxTeams: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: true },
      minSquadSize: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      maxSquadSize: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      pointsWin: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 3 },
      pointsDraw: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 1 },
      pointsLoss: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
      // Null means "use the game format default"
      halfMinutes: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      extraTimeHalfMinutes: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      yellowCardNoticeThreshold: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: 2,
      },
      groupsCount: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      qualifiersPerGroup: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      cityPlaceId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "places", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      venuePlaceId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "places", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      venueDetails: { type: DataTypes.STRING(500), allowNull: true },
      contactPhone: { type: DataTypes.CHAR(10), allowNull: true },
      isStreamingEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      updatedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "tournaments",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_tournaments_age_group_id", fields: ["age_group_id"] },
        { name: "fk_tournaments_game_format_id", fields: ["game_format_id"] },
        { name: "fk_tournaments_gender_category_id", fields: ["gender_category_id"] },
        { name: "ft_tournaments_name", type: "FULLTEXT", fields: ["name"] },
        { name: "idx_tournaments_city_place_id_status", fields: ["city_place_id", "status"] },
        { name: "idx_tournaments_name", fields: ["name"] },
        { name: "idx_tournaments_organizer_id_status", fields: ["organizer_id", "status"] },
        { name: "idx_tournaments_status_end_date", fields: ["status", "end_date"] },
        { name: "idx_tournaments_status_start_date", fields: ["status", "start_date"] },
        { name: "idx_tournaments_venue_place_id", fields: ["venue_place_id"] },
        { name: "uq_tournaments_slug", unique: true, fields: ["slug"] },
        { name: "uq_tournaments_uuid", unique: true, fields: ["uuid"] },
      ],
      paranoid: true,
    },
  );

  Tournament.associate = (models) => {
    Tournament.belongsTo(models.User, { foreignKey: "organizerId", as: "organizer" });
    Tournament.belongsTo(models.Place, { foreignKey: "cityPlaceId", as: "city" });
    Tournament.belongsTo(models.Place, { foreignKey: "venuePlaceId", as: "venue" });
    Tournament.belongsTo(models.GameFormat, { foreignKey: "gameFormatId", as: "gameFormat" });
    Tournament.belongsTo(models.AgeGroup, { foreignKey: "ageGroupId", as: "ageGroup" });
    Tournament.belongsTo(models.GenderCategory, {
      foreignKey: "genderCategoryId",
      as: "genderCategory",
    });
    Tournament.hasMany(models.TournamentGround, { foreignKey: "tournamentId", as: "grounds" });
    Tournament.hasMany(models.TournamentRule, {
      foreignKey: "tournamentId",
      as: "tournamentRules",
    });
  };

  return Tournament;
};
