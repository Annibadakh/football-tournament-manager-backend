"use strict";

// Word search for tournaments: name, and venue/city text (via the places table)
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      "ALTER TABLE tournaments ADD FULLTEXT INDEX ft_tournaments_name (name)",
    );
    await queryInterface.sequelize.query(
      "ALTER TABLE places ADD FULLTEXT INDEX ft_places_text (name, area, city, district)",
    );
  },

  async down(queryInterface) {
    await queryInterface.removeIndex("places", "ft_places_text");
    await queryInterface.removeIndex("tournaments", "ft_tournaments_name");
  },
};
