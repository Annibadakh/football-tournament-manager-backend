// Sequelize can't declare a column's SRID. MySQL only uses the SPATIAL index ("near me" searches)
// when places.location is restricted to SRID 4326 (GPS latitude/longitude), so set it here.
// Databases built by the old migrations already have it; this does nothing there.
module.exports = {
  description: "places.location: POINT SRID 4326 so the spatial index is used",
  transaction: false,
  async up({ sequelize, log }) {
    const [[column]] = await sequelize.query(
      `SELECT srs_id AS srid FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = 'places' AND column_name = 'location'`,
    );
    if (column?.srid === 4326) {
      log("already SRID 4326");
      return;
    }
    // MySQL won't change the SRID while the spatial index exists: drop it, change, re-create it
    const [indexes] = await sequelize.query(
      "SHOW INDEX FROM places WHERE Key_name = 'sidx_places_location'",
    );
    if (indexes.length) await sequelize.query("ALTER TABLE places DROP INDEX sidx_places_location");
    await sequelize.query("ALTER TABLE places MODIFY location POINT NOT NULL SRID 4326");
    await sequelize.query("ALTER TABLE places ADD SPATIAL INDEX sidx_places_location (location)");
    log("places.location set to SRID 4326 (spatial index rebuilt)");
  },
};
