// Every account role and status, named demo logins (personas), and pools of players by age and
// gender that later steps build squads from
const { hashPassword } = require("../../../services/password.service");
const { ACCOUNT_ROLE, ACCOUNT_STATUS, GENDER } = require("../../../constants/user.constants");
const { FIRST_NAMES, REGIONAL } = require("../data/names");

const DEMO_PASSWORD = "Demo@1234";
const DEMO_DOMAIN = "maidaan.demo";

// Where pool players live (weights): most around Pune so "near me" is busy, some in every state
// prettier-ignore
const CITY_WEIGHTS = [
  ["pune", 30], ["pcmc", 12], ["talegaon", 4], ["lonavala", 2], ["mumbai", 8], ["nagpur", 3],
  ["kolhapur", 3], ["bengaluru", 7], ["kolkata", 7], ["panaji", 4], ["margao", 3], ["kochi", 5],
  ["malappuram", 4], ["delhi", 5], ["hyderabad", 4], ["shillong", 3], ["aizawl", 2],
];

// Players grouped by who can play which category (age groups, women's, veterans)
const POOLS = [
  { key: "men", count: 110, gender: GENDER.MALE, ages: [18, 34] },
  { key: "youth", count: 80, gender: GENDER.MALE, ages: [15, 18] },
  { key: "kids", count: 40, gender: GENDER.MALE, ages: [11, 13] },
  { key: "women", count: 50, gender: GENDER.FEMALE, ages: [16, 38] },
  { key: "veterans", count: 45, gender: GENDER.MALE, ages: [35, 52] },
  { key: "other", count: 3, gender: GENDER.OTHER, ages: [20, 30] },
];

const BIOS = [
  "Weekend footballer, never misses a Sunday game.",
  "Left-footed and proud of it.",
  "Played district level for my school team.",
  "Turf regular. Always up for a 5-a-side.",
  "Coach by day, centre-back by night.",
  "Fan of attacking football and late winners.",
  "Captain of my college team, 2 inter-college titles.",
  "Goalkeeper who likes to play out from the back.",
];

// Named logins listed on the login sheet. Positions are codes from the positions master list.
// prettier-ignore
const PERSONAS = [
  { key: "owner", email: "owner", fullName: "Vikram Deshpande", role: "SUPERADMIN", city: "pune", age: 41, gender: "MALE" },
  { key: "admin", email: "admin", fullName: "Neha Joshi", role: "ADMIN", city: "pune", age: 33, gender: "FEMALE" },
  { key: "adminQuiet", email: "admin.quiet", fullName: "Sameer Gupta", role: "ADMIN", city: "delhi", age: 36, gender: "MALE", note: "admin with no tournaments yet" },
  { key: "organizer", email: "organizer", fullName: "Omkar Patil", role: "ORGANIZER", city: "pune", age: 38, gender: "MALE", note: "busy organizer: tournaments in every status" },
  { key: "organizerSouth", email: "organizer.south", fullName: "Kavya Hegde", role: "ORGANIZER", city: "bengaluru", age: 31, gender: "FEMALE", note: "small organizer (1–2 tournaments)" },
  { key: "organizerGoa", email: "organizer.goa", fullName: "Joel Fernandes", role: "ORGANIZER", city: "panaji", age: 44, gender: "MALE" },
  { key: "organizerKolkata", email: "organizer.kolkata", fullName: "Arjun Banerjee", role: "ORGANIZER", city: "kolkata", age: 39, gender: "MALE" },
  { key: "organizerKerala", email: "organizer.kerala", fullName: "Anand Nair", role: "ORGANIZER", city: "kochi", age: 35, gender: "MALE" },
  { key: "organizerNew", email: "organizer.new", fullName: "Gauri Kale", role: "ORGANIZER", city: "pcmc", age: 29, gender: "FEMALE", note: "new organizer: no tournaments (empty states)" },
  { key: "organizerBlocked", email: "organizer.blocked", fullName: "Deepak Verma", role: "ORGANIZER", status: "BLOCKED", city: "delhi", age: 45, gender: "MALE", note: "blocked: can't log in" },
  { key: "player", email: "player", fullName: "Rohan Shinde", city: "pune", age: 24, gender: "MALE", positions: ["FWD", "MID"], note: "star striker: goals, awards, many tournaments" },
  { key: "playerWomen", email: "player.women", fullName: "Priya Sawant", city: "pune", age: 22, gender: "FEMALE", positions: ["MID", "FWD"], note: "star of the women's tournaments" },
  { key: "captain", email: "captain", fullName: "Aditya Jadhav", city: "pune", age: 27, gender: "MALE", positions: ["DEF", "MID"], note: "captain: requests, squad invites, payments" },
  { key: "scorer", email: "scorer", fullName: "Tanmay Gokhale", city: "pcmc", age: 26, gender: "MALE", positions: ["GK"], note: "scorer who also plays in the same tournament" },
  { key: "media", email: "media", fullName: "Sneha Kadam", city: "pune", age: 25, gender: "FEMALE", positions: [], emailOff: true, note: "media operator (streams); all optional emails off" },
  { key: "allRounder", email: "allrounder", fullName: "Siddharth Rane", city: "talegaon", age: 29, gender: "MALE", positions: ["GK", "DEF", "MID", "FWD"], note: "profile with all 4 positions" },
  { key: "pending", email: "pending", fullName: "Kunal More", status: "PENDING_VERIFICATION", city: "pune", age: 21, gender: "MALE", note: "signed up, email not verified yet" },
  { key: "blocked", email: "blocked", fullName: "Imran Shaikh", status: "BLOCKED", city: "mumbai", age: 28, gender: "MALE", positions: ["DEF"], note: "blocked member" },
];

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { User, UserPosition, Position } = models;
  const cities = ctx.places.cities;
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const positionIds = Object.fromEntries(
    (await Position.findAll({ attributes: ["id", "code"] })).map((p) => [p.code, p.id]),
  );

  const usedEmails = new Set();
  const emailFor = (local) => {
    const base = local.toLowerCase().replace(/[^a-z0-9.]+/g, "");
    let email = `${base}@${DEMO_DOMAIN}`;
    for (let n = 2; usedEmails.has(email); n += 1) email = `${base}${n}@${DEMO_DOMAIN}`;
    usedEmails.add(email);
    return email;
  };
  let phoneCounter = 0;
  const nextPhone = () => `9${String(810000000 + (phoneCounter += 1))}`;

  const positionRows = [];
  const randomPositions = () => {
    if (random.chance(0.04)) return [];
    if (random.chance(0.12)) return random.chance(0.3) ? ["GK", "DEF"] : ["GK"];
    return random.sample(
      ["DEF", "MID", "FWD"],
      random.weighted([
        [1, 5],
        [2, 4],
        [3, 1],
      ]),
    );
  };

  // ---------- personas ----------
  const personas = {};
  for (const persona of PERSONAS) {
    const status = ACCOUNT_STATUS[persona.status ?? "VERIFIED"];
    const user = await User.create({
      fullName: persona.fullName,
      email: emailFor(persona.email),
      phone: nextPhone(),
      passwordHash,
      accountRole: ACCOUNT_ROLE[persona.role ?? "MEMBER"],
      accountStatus: status,
      emailVerifiedAt: status === ACCOUNT_STATUS.PENDING_VERIFICATION ? null : time.daysAgo(200),
      dateOfBirth: time.birthDateForAge(persona.age, random.int(0, 300)),
      gender: GENDER[persona.gender],
      cityPlaceId: cities[persona.city].place.id,
      bio: persona.role ? null : random.pick(BIOS),
      lastLoginAt: status === ACCOUNT_STATUS.VERIFIED ? time.ago(random.int(10, 3000)) : null,
      emailMatchUpdates: !persona.emailOff,
      emailTeamUpdates: !persona.emailOff,
      emailAwardUpdates: !persona.emailOff,
    });
    (persona.positions ?? []).forEach((code, index) =>
      positionRows.push({ userId: user.id, positionId: positionIds[code], isPrimary: index === 0 }),
    );
    personas[persona.key] = {
      ...persona,
      user,
      city: persona.city,
      region: cities[persona.city].region,
      positions: persona.positions ?? [],
      gender: GENDER[persona.gender],
      age: persona.age,
    };
  }
  const owner = personas.owner.user;
  await User.update({ createdBy: owner.id }, { where: { accountRole: ACCOUNT_ROLE.ADMIN } });
  await User.update(
    { createdBy: personas.admin.user.id },
    { where: { accountRole: ACCOUNT_ROLE.ORGANIZER } },
  );

  // ---------- pools of verified players ----------
  const makePerson = ({ gender, ages: [minAge, maxAge] }) => {
    const cityKey = random.weighted(CITY_WEIGHTS);
    const city = cities[cityKey];
    const nameGender = { [GENDER.MALE]: "male", [GENDER.FEMALE]: "female" }[gender] ?? "other";
    const first = random.pick(FIRST_NAMES[nameGender]);
    const last = random.pick(REGIONAL[city.region].surnames);
    return { first, last, cityKey, age: random.int(minAge, maxAge) };
  };

  const pools = {};
  for (const pool of POOLS) {
    const rows = [];
    const meta = [];
    for (let i = 0; i < pool.count; i += 1) {
      const person = makePerson(pool);
      const neverLoggedIn = random.chance(0.1);
      rows.push({
        fullName: `${person.first} ${person.last}`,
        email: emailFor(`${person.first}.${person.last}`),
        phone: nextPhone(),
        passwordHash,
        accountRole: ACCOUNT_ROLE.MEMBER,
        accountStatus: ACCOUNT_STATUS.VERIFIED,
        emailVerifiedAt: time.daysAgo(random.int(20, 500)),
        // A few profiles are left half-filled (no birth date / gender / city)
        dateOfBirth: random.chance(0.05)
          ? null
          : time.birthDateForAge(person.age, random.int(0, 360)),
        gender: random.chance(0.03) ? null : pool.gender,
        cityPlaceId: random.chance(0.05) ? null : cities[person.cityKey].place.id,
        bio: random.chance(0.4) ? random.pick(BIOS) : null,
        lastLoginAt: neverLoggedIn ? null : time.ago(random.int(5, 60 * 24 * 60)),
        emailMatchUpdates: !random.chance(0.08),
        emailTeamUpdates: !random.chance(0.05),
        emailAwardUpdates: !random.chance(0.05),
      });
      meta.push({
        cityKey: person.cityKey,
        region: cities[person.cityKey].region,
        positions: randomPositions(),
        age: person.age,
        gender: pool.gender,
        pool: pool.key,
      });
    }
    const users = await User.bulkCreate(rows);
    pools[pool.key] = users.map((user, index) => {
      meta[index].positions.forEach((code, order) =>
        positionRows.push({
          userId: user.id,
          positionId: positionIds[code],
          isPrimary: order === 0,
        }),
      );
      return { user, ...meta[index] };
    });
  }

  // ---------- guests: added by an organizer or captain by email, never claimed ----------
  const guestRows = [];
  const guestMeta = [];
  for (let i = 0; i < 30; i += 1) {
    const gender = i % 5 === 4 ? GENDER.FEMALE : GENDER.MALE;
    const person = makePerson({ gender, ages: [17, 32] });
    const addedBy = random.pick([personas.organizer, personas.captain, personas.organizerSouth]);
    guestRows.push({
      fullName: `${person.first} ${person.last}`,
      email: emailFor(`guest.${person.first}.${person.last}`),
      phone: null,
      passwordHash: null,
      accountRole: ACCOUNT_ROLE.MEMBER,
      accountStatus: ACCOUNT_STATUS.GUEST,
      // Captains often know a guest's age and city, not always
      dateOfBirth: random.chance(0.5) ? time.birthDateForAge(person.age) : null,
      gender,
      cityPlaceId: random.chance(0.6) ? cities[person.cityKey].place.id : null,
      createdBy: addedBy.user.id,
    });
    guestMeta.push({
      cityKey: person.cityKey,
      region: cities[person.cityKey].region,
      gender,
      age: person.age,
      positions: [random.pick(["DEF", "MID", "FWD", "GK"])],
      addedBy: addedBy.key,
    });
  }
  const guests = (await User.bulkCreate(guestRows)).map((user, index) => {
    // A guest's position is auto-added when a captain picks it for them
    positionRows.push({
      userId: user.id,
      positionId: positionIds[guestMeta[index].positions[0]],
      isPrimary: true,
    });
    return { user, ...guestMeta[index] };
  });

  // ---------- more unverified sign-ups ----------
  const pendingRows = ["Harsh Pawar", "Tejal Naik", "Manas Thorat"].map((fullName, i) => ({
    fullName,
    email: emailFor(`pending.${fullName.replace(" ", ".")}`),
    phone: nextPhone(),
    passwordHash,
    accountRole: ACCOUNT_ROLE.MEMBER,
    accountStatus: ACCOUNT_STATUS.PENDING_VERIFICATION,
    gender: i === 1 ? GENDER.FEMALE : GENDER.MALE,
  }));
  await User.bulkCreate(pendingRows);

  await UserPosition.bulkCreate(positionRows);

  ctx.users = {
    personas,
    pools,
    guests,
    password: DEMO_PASSWORD,
    domain: DEMO_DOMAIN,
    positionIds,
  };
  const total = await User.count();
  return {
    personas: PERSONAS.length,
    "verified players": Object.entries(pools)
      .map(([key, list]) => `${key} ${list.length}`)
      .join(", "),
    guests: guests.length,
    "pending sign-ups": pendingRows.length + 1,
    "users in total": total,
    "player positions": positionRows.length,
    "password for every login": DEMO_PASSWORD,
  };
};

module.exports = {
  name: "accounts",
  description: "personas in every role/status, player pools, guests, positions",
  run,
  PERSONAS,
};
