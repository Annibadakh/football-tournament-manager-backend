// Team plans per tournament (docs/plans/demo-seed-data.md, "Teams, squads, staff, invites").
//
// A plan is either `{ count, status }` (that many teams, all alike) or `{ teams: [...] }`.
// Team fields (all optional):
//   status     PENDING_APPROVAL | REJECTED | AWAITING_PAYMENT | CONFIRMED | WITHDRAWN | REMOVED
//   source     ORGANIZER (added by the organizer) | REQUEST (a captain asked to join)
//   captain    persona key, or "guest" (an unclaimed guest the organizer made captain)
//   size       players incl. captain: a number, "min", "max", "below" (under the minimum),
//              "captain" (captain only); default: random between the squad limits
//   locked     squad locked by the organizer
//   players    persona keys who play in this team
//   invited    persona keys with a pending squad invite to this team
//   extra      { invited, invitedGuests, declined, cancelled, removed, expired }: members in
//              those statuses on top of the active squad
//   rejectionReason, requestNumber (2 = the captain's second request)
const TEAM_PLANS = {
  draftReady: {
    teams: [
      { status: "AWAITING_PAYMENT", size: "captain" },
      { status: "AWAITING_PAYMENT", size: "captain", captain: "guest" },
    ],
  },
  openMixed: {
    teams: [
      { status: "CONFIRMED", size: "max", locked: true, players: ["player", "playerWomen"] },
      { status: "CONFIRMED", source: "REQUEST", locked: true, extra: { removed: 1 } },
      { status: "CONFIRMED", extra: { invited: 2, declined: 1 } },
      { status: "CONFIRMED", source: "REQUEST", extra: { invitedGuests: 1, cancelled: 1 } },
      { status: "CONFIRMED", size: "min", extra: { expired: 1 } },
      { status: "CONFIRMED", captain: "guest", size: "captain" },
      { status: "AWAITING_PAYMENT", source: "REQUEST", size: 8, invited: ["allRounder"] },
      { status: "AWAITING_PAYMENT", size: "below" },
      { status: "AWAITING_PAYMENT", source: "REQUEST", size: 9, extra: { invited: 1 } },
      {
        status: "REJECTED",
        source: "REQUEST",
        captain: "captain",
        size: 4,
        rejectionReason:
          "Squad list was incomplete and the team name is already used in our league.",
      },
      {
        status: "PENDING_APPROVAL",
        source: "REQUEST",
        captain: "captain",
        requestNumber: 2,
        size: 6,
      },
      { status: "PENDING_APPROVAL", source: "REQUEST", size: 7 },
      { status: "WITHDRAWN", source: "REQUEST", size: 5 },
      { status: "REMOVED", size: 6 },
    ],
  },
  openFreeFull: {
    teams: [
      ...Array.from({ length: 6 }, () => ({ status: "CONFIRMED" })),
      { status: "CONFIRMED", source: "REQUEST", size: "below" },
      { status: "CONFIRMED", source: "REQUEST", locked: true },
      // Waits for a slot: the tournament is full
      { status: "PENDING_APPROVAL", source: "REQUEST", size: 6 },
    ],
  },
  openClosed: {
    teams: [
      { status: "CONFIRMED", locked: true, players: ["playerWomen"] },
      { status: "CONFIRMED", locked: true },
      { status: "CONFIRMED", source: "REQUEST", locked: true },
      { status: "CONFIRMED", source: "REQUEST" },
      { status: "CONFIRMED", size: "max" },
      { status: "AWAITING_PAYMENT", size: "min" },
    ],
  },
  ongoingLeague: { count: 6, status: "CONFIRMED", locked: true, players: { 0: ["playerWomen"] } },
  ongoingKnockout: {
    count: 8,
    status: "CONFIRMED",
    locked: true,
    captains: { 0: "captain" },
    players: { 0: ["player"], 3: ["allRounder"] },
    removedPerTeam: 1,
  },
  ongoingStreaming: { count: 8, status: "CONFIRMED", locked: true },
  ongoingGroups: { count: 6, status: "CONFIRMED", locked: true },
  ongoingToday: {
    count: 8,
    status: "CONFIRMED",
    locked: true,
    players: { 0: ["scorer"], 1: ["player"] },
  },
  completedRecent: {
    count: 8,
    status: "CONFIRMED",
    locked: true,
    captains: { 0: "captain" },
    players: { 0: ["player"], 2: ["allRounder"] },
  },
  completedOld: { count: 5, status: "CONFIRMED", locked: true, players: { 0: ["playerWomen"] } },
  completedGroups: { count: 8, status: "CONFIRMED", locked: true },
  cancelledOpen: {
    teams: [
      { status: "CONFIRMED", captain: "captain", size: 7 },
      { status: "CONFIRMED", source: "REQUEST", size: 8 },
      { status: "AWAITING_PAYMENT", size: 6 },
      { status: "PENDING_APPROVAL", source: "REQUEST", size: 4 },
    ],
  },
  cancelledOngoing: { count: 8, status: "CONFIRMED", locked: true, players: { 0: ["player"] } },
  openKids: {
    teams: [
      { status: "CONFIRMED" },
      { status: "AWAITING_PAYMENT", source: "REQUEST", extra: { invited: 2 } },
      { status: "PENDING_APPROVAL", source: "REQUEST", size: 5 },
    ],
  },
  ongoingKerala: { count: 8, status: "CONFIRMED", locked: true },
  completedKolkata: { count: 5, status: "CONFIRMED", locked: true },
  completedBlockedOrganizer: {
    count: 6,
    status: "CONFIRMED",
    locked: true,
    captains: { 1: "guest" },
  },
};

// Which players a tournament's squads come from (gender + age category). "men<=20" = men aged 20
// or under, "youth>=18" = youth aged 18 or over.
const eligiblePools = (gender, age) => {
  if (age === "U14") return ["kids"];
  if (age === "U19") return ["youth"];
  if (age === "U21") return ["youth", "men<=20"];
  if (age === "VETERANS") return ["veterans"];
  if (gender === "WOMEN") return ["women"];
  if (gender === "MIXED") return ["men", "women", "other"];
  return ["men", "youth>=18"];
};

// Team names: a real neighbourhood + a football-style suffix
// prettier-ignore
const AREAS = {
  pune: ["Kothrud", "Baner", "Aundh", "Shivajinagar", "Hadapsar", "Kharadi", "Deccan", "Camp", "Sinhagad", "Katraj", "Viman Nagar", "Koregaon Park", "Bavdhan", "Warje", "Sadashiv Peth", "Erandwane"],
  pcmc: ["Nigdi", "Akurdi", "Chinchwad", "Pimple Saudagar", "Bhosari", "Ravet", "Wakad", "Moshi", "Thergaon", "Sangvi"],
  talegaon: ["Talegaon", "Vadgaon", "Kamshet", "Somatane", "Induri", "Navlakh Umbre", "Varale", "Ambi"],
  lonavala: ["Lonavala", "Khandala", "Kune", "Tungarli"],
  mumbai: ["Andheri", "Bandra", "Dadar", "Colaba", "Powai", "Malad"],
  nagpur: ["Sitabuldi", "Dharampeth", "Sadar", "Manish Nagar", "Pratap Nagar", "Wardhaman Nagar", "Itwari", "Mahal"],
  kolhapur: ["Rajarampuri", "Shivaji Peth", "Mangalwar Peth", "Tarabai Park", "Kasba Bawda", "Ujalaiwadi", "Shiroli", "Kalamba"],
  bengaluru: ["Koramangala", "Indiranagar", "Jayanagar", "Whitefield", "HSR", "Malleshwaram", "Hebbal", "BTM"],
  kolkata: ["Salt Lake", "Howrah", "Behala", "Garia", "Dum Dum", "Tollygunge", "Barasat", "Park Circus"],
  panaji: ["Campal", "Miramar", "Porvorim", "Taleigao", "Dona Paula", "Ribandar"],
  malappuram: ["Kottappadi", "Manjeri", "Tirur", "Perinthalmanna", "Kondotty", "Nilambur", "Areekode", "Edavanna"],
  delhi: ["Dwarka", "Rohini", "Saket", "Karol Bagh", "Janakpuri", "Lajpat Nagar"],
};
const SUFFIXES = [
  "FC",
  "United",
  "Kings",
  "Strikers",
  "Warriors",
  "Rangers",
  "Tigers",
  "Athletic",
  "Sporting",
  "Rovers",
  "Blasters",
  "Titans",
  "Eagles",
  "Lions",
];
const SUFFIXES_BY_AGE = {
  U14: ["Cubs", "Juniors", "Colts", "Young Stars"],
  VETERANS: ["Veterans", "Masters", "Legends", "Old Boys"],
};

module.exports = { TEAM_PLANS, eligiblePools, AREAS, SUFFIXES, SUFFIXES_BY_AGE };
