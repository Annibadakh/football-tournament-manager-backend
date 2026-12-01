import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { parseCmsLink, internalPath } = require("../utils/cmsLink");
const cmsService = require("../services/cms.service");
const feedService = require("../services/feed.service");
const feedRepository = require("../repositories/feed.repository");
const placeRepository = require("../repositories/place.repository");
const uploadService = require("../services/upload.service");
const { toRows } = require("../services/cmsStats.service");
const { homeQuerySchema, createItemSchema } = require("../validations/cms.schema");
const { CMS_KIND, CMS_STATUS, CMS_TARGET_SCOPE } = require("../constants/cms.constants");
const { ENTITY_TYPE } = require("../constants/common.constants");
const { ACCOUNT_ROLE } = require("../constants/user.constants");
const { UPLOAD_PURPOSE } = require("../constants/upload.constants");

afterEach(() => vi.restoreAllMocks());

const APP = "https://maidaanapp.live";

describe("CMS links", () => {
  it.each([
    ["", { kind: "none" }],
    [
      "/tournaments/winter-cup-1a2b",
      { kind: "internal", targetType: ENTITY_TYPE.TOURNAMENT, targetId: "winter-cup-1a2b" },
    ],
    [
      "https://maidaanapp.live/players/91c4f3b6-1530-41cf-a208-e3bc6863b172?ref=x",
      {
        kind: "internal",
        targetType: ENTITY_TYPE.PLAYER,
        targetId: "91c4f3b6-1530-41cf-a208-e3bc6863b172",
      },
    ],
    ["https://boots.example.com/sale", { kind: "external", url: "https://boots.example.com/sale" }],
  ])("%s", (input, expected) => expect(parseCmsLink(input, APP)).toEqual(expected));

  it("rejects plain http, unknown app pages and junk", () => {
    expect(parseCmsLink("http://boots.example.com", APP).kind).toBe("invalid");
    expect(parseCmsLink("/dashboard/users", APP).kind).toBe("invalid");
    expect(parseCmsLink("https://maidaanapp.live/login", APP).kind).toBe("invalid");
    expect(parseCmsLink("javascript:alert(1)", APP).kind).toBe("invalid");
    expect(parseCmsLink("not a link", APP).kind).toBe("invalid");
  });

  it("builds the page path back", () => {
    expect(internalPath(ENTITY_TYPE.MATCH, "abc")).toBe("/matches/abc");
    expect(internalPath(null, null)).toBeNull();
  });
});

describe("serving rules", () => {
  const item = (kind, targets = [], extra = {}) => ({ kind, targets, ...extra });
  const kopargaon = { city: "Kopargaon", district: "Ahilyanagar", state: "Maharashtra" };

  it("shows untargeted items everywhere, targeted ones only inside the target", () => {
    const inState = item(CMS_KIND.POSTER, [{ scope: CMS_TARGET_SCOPE.STATE, name: "maharashtra" }]);
    const otherCity = item(CMS_KIND.POSTER, [{ scope: CMS_TARGET_SCOPE.CITY, name: "Pune" }]);
    const inDistrict = item(CMS_KIND.POSTER, [
      { scope: CMS_TARGET_SCOPE.CITY, name: "Pune" },
      { scope: CMS_TARGET_SCOPE.DISTRICT, name: "Ahilyanagar" },
    ]);
    expect(cmsService.matchesLocation(item(CMS_KIND.AD), kopargaon)).toBe(true);
    expect(cmsService.matchesLocation(inState, kopargaon)).toBe(true);
    expect(cmsService.matchesLocation(otherCity, kopargaon)).toBe(false);
    expect(cmsService.matchesLocation(inDistrict, kopargaon)).toBe(true);
    // No location (all India): only untargeted items
    expect(cmsService.matchesLocation(inState, null)).toBe(false);
    expect(cmsService.matchesLocation(item(CMS_KIND.AD), null)).toBe(true);
  });

  it("keeps admin order and the per-slot limits (5 posters, 1 announcement, 2 ads)", () => {
    const items = [
      ...Array.from({ length: 7 }, (_, i) => item(CMS_KIND.POSTER, [], { n: i })),
      item(CMS_KIND.ANNOUNCEMENT, [], { n: 1 }),
      item(CMS_KIND.ANNOUNCEMENT, [], { n: 2 }),
      ...Array.from({ length: 3 }, (_, i) => item(CMS_KIND.AD, [], { n: i })),
    ];
    const picked = cmsService.pickServingItems(items, null);
    expect(picked[CMS_KIND.POSTER].map((i) => i.n)).toEqual([0, 1, 2, 3, 4]);
    expect(picked[CMS_KIND.ANNOUNCEMENT].map((i) => i.n)).toEqual([1]);
    expect(picked[CMS_KIND.AD]).toHaveLength(2);
  });

  it("works out the admin status from on/off and the window", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const at = (iso) => new Date(iso);
    expect(
      cmsService.statusOf(
        { isActive: true, startsAt: at("2026-12-01T00:00:00Z"), endsAt: null },
        now,
      ),
    ).toBe(CMS_STATUS.LIVE);
    expect(
      cmsService.statusOf(
        { isActive: true, startsAt: at("2026-12-11T00:00:00Z"), endsAt: null },
        now,
      ),
    ).toBe(CMS_STATUS.SCHEDULED);
    expect(
      cmsService.statusOf(
        {
          isActive: true,
          startsAt: at("2026-12-01T00:00:00Z"),
          endsAt: at("2026-12-05T00:00:00Z"),
        },
        now,
      ),
    ).toBe(CMS_STATUS.EXPIRED);
    expect(
      cmsService.statusOf(
        { isActive: false, startsAt: at("2026-12-01T00:00:00Z"), endsAt: null },
        now,
      ),
    ).toBe(CMS_STATUS.PAUSED);
  });
});

describe("ad counters", () => {
  it("turns Redis hash fields into one row per item for the day", () => {
    expect(toRows("2026-12-10", { "7:i": "40", "7:c": "3", "9:i": "5" })).toEqual([
      { itemId: 7, day: "2026-12-10", impressions: 40, clicks: 3 },
      { itemId: 9, day: "2026-12-10", impressions: 5, clicks: 0 },
    ]);
  });
});

describe("home location", () => {
  it("validates the query (both coordinates or none)", () => {
    expect(homeQuerySchema.safeParse({ latitude: "19.9" }).success).toBe(false);
    expect(homeQuerySchema.parse({ latitude: "19.9", longitude: "74.5" })).toEqual({
      latitude: 19.9,
      longitude: 74.5,
    });
    expect(homeQuerySchema.safeParse({ placeId: "x" }).success).toBe(false);
  });

  it("rounds GPS to about 1 km for the shared cache", () => {
    expect(feedService.locationKey({ latitude: 19.88123, longitude: 74.48777 })).toBe(
      "g:19.88,74.49",
    );
    expect(feedService.locationKey({ placeId: "p-1" })).toBe("p:p-1");
    expect(feedService.locationKey({})).toBe("india");
  });

  it("GPS uses the nearest stored place for city, district and state", async () => {
    vi.spyOn(feedRepository, "findNearestPlace").mockResolvedValue({
      uuid: "p-1",
      name: "Kopargaon",
      city: "Kopargaon",
      district: "Ahilyanagar",
      state: "Maharashtra",
      latitude: "19.88",
      longitude: "74.48",
    });
    const location = await feedService.resolveLocation({ latitude: 19.9, longitude: 74.5 });
    expect(location).toMatchObject({
      source: "gps",
      label: "Kopargaon",
      district: "Ahilyanagar",
      latitude: 19.9,
      longitude: 74.5,
    });
  });

  it("GPS far from any known place still works (all-India targeting, distance feeds)", async () => {
    vi.spyOn(feedRepository, "findNearestPlace").mockResolvedValue(null);
    const location = await feedService.resolveLocation({ latitude: 28.6, longitude: 77.2 });
    expect(location).toMatchObject({ source: "gps", city: null, label: "your location" });
  });

  it("an unknown place id is a 400", async () => {
    vi.spyOn(placeRepository, "findPlaceByUuid").mockResolvedValue(null);
    await expect(feedService.resolveLocation({ placeId: "missing" })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe("CMS item validation", () => {
  it("accepts a sponsored card and rejects bad scopes and long titles", () => {
    expect(
      createItemSchema.safeParse({
        kind: CMS_KIND.AD,
        title: "Football boots sale",
        link: "https://boots.example.com",
        targets: [
          { scope: CMS_TARGET_SCOPE.CITY, placeId: "91c4f3b6-1530-41cf-a208-e3bc6863b172" },
        ],
      }).success,
    ).toBe(true);
    expect(createItemSchema.safeParse({ kind: 9, title: "x" }).success).toBe(false);
    expect(
      createItemSchema.safeParse({ kind: CMS_KIND.POSTER, title: "y".repeat(121) }).success,
    ).toBe(false);
  });

  it("only admins can upload home page images", async () => {
    await expect(
      uploadService.createUpload(
        { uuid: "u", accountRole: ACCOUNT_ROLE.ORGANIZER },
        { purpose: UPLOAD_PURPOSE.CMS_IMAGE, contentType: "image/webp", size: 1000 },
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});
