// Cities and grounds, stored the same way a Google Places lookup would store them
const { upsertPlace } = require("../../../repositories/place.repository");
const { CITIES, VENUES } = require("../data/places");

const CITY_TYPES = ["locality", "political"];
const VENUE_TYPES = ["establishment", "point_of_interest"];

const run = async (ctx) => {
  const cities = {};
  for (const city of CITIES) {
    const place = await upsertPlace({
      googlePlaceId: `demo_city_${city.key}`,
      name: city.name,
      formattedAddress: `${city.name}, ${city.state} ${city.pincode}, India`,
      area: null,
      city: city.name,
      district: city.district,
      state: city.state,
      pincode: city.pincode,
      latitude: city.lat,
      longitude: city.lng,
      types: CITY_TYPES,
    });
    cities[city.key] = { ...city, place };
  }

  const venues = {};
  for (const [cityKey, name, area, lat, lng] of VENUES) {
    const city = cities[cityKey];
    const place = await upsertPlace({
      googlePlaceId: `demo_venue_${cityKey}_${area.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
      name,
      formattedAddress: `${name}, ${area}, ${city.name}, ${city.state} ${city.pincode}, India`,
      area,
      city: city.name,
      district: city.district,
      state: city.state,
      pincode: city.pincode,
      latitude: lat,
      longitude: lng,
      types: VENUE_TYPES,
    });
    (venues[cityKey] ??= []).push(place);
  }

  ctx.places = { cities, venues };
  return {
    cities: Object.keys(cities).length,
    states: new Set(CITIES.map((c) => c.state)).size,
    venues: VENUES.length,
  };
};

module.exports = { name: "places", description: "cities in 9 states and their grounds", run };
