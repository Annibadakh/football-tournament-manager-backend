const { DataTypes } = require("sequelize");

module.exports = (sequelize) =>
  sequelize.define(
    "Place",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      googlePlaceId: { type: DataTypes.STRING(255), allowNull: false },
      name: { type: DataTypes.STRING(255), allowNull: false },
      formattedAddress: { type: DataTypes.STRING(500), allowNull: true },
      area: { type: DataTypes.STRING(150), allowNull: true },
      city: { type: DataTypes.STRING(150), allowNull: true },
      district: { type: DataTypes.STRING(150), allowNull: true },
      state: { type: DataTypes.STRING(150), allowNull: true },
      pincode: { type: DataTypes.STRING(10), allowNull: true },
      latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
      longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
      // Written through ST_GeomFromText in the repository; never read back (lat/lng columns are)
      location: { type: DataTypes.GEOMETRY("POINT", 4326), allowNull: false },
      types: { type: DataTypes.JSON, allowNull: true },
      detailsFetchedAt: { type: DataTypes.DATE, allowNull: false },
    },
    {
      tableName: "places",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "ft_places_text", type: "FULLTEXT", fields: ["name", "area", "city", "district"] },
        { name: "idx_places_city", fields: ["city"] },
        { name: "idx_places_district", fields: ["district"] },
        { name: "idx_places_state", fields: ["state"] },
        { name: "sidx_places_location", type: "SPATIAL", fields: ["location"] },
        { name: "uq_places_google_place_id", unique: true, fields: ["google_place_id"] },
        { name: "uq_places_uuid", unique: true, fields: ["uuid"] },
      ],
      defaultScope: { attributes: { exclude: ["location"] } },
    },
  );
