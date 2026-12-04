import { createRequire } from "module";

const require = createRequire(import.meta.url);
const cache = require("../services/cache.service");
const { publicCache } = require("../middlewares/cache.middleware");
const { isLivePoll } = require("../middlewares/rateLimit.middleware");
const { toFulltextQuery } = require("../utils/search");
const { withClock } = require("../services/liveState.service");
const maintenance = require("../services/maintenance.service");
const refreshTokenRepository = require("../repositories/refreshToken.repository");
const otpRepository = require("../repositories/otp.repository");
const inviteRepository = require("../repositories/invite.repository");
const notificationRepository = require("../repositories/notification.repository");
const trustedDeviceRepository = require("../repositories/trustedDevice.repository");
const auditRepository = require("../repositories/audit.repository");
const { MATCH_PERIOD } = require("../constants/match.constants");

afterEach(() => {
  vi.restoreAllMocks();
  cache.clearMemory();
});

describe("cache (in-process fallback)", () => {
  it("loads once, then serves the stored copy", async () => {
    const load = vi.fn().mockResolvedValue({ rows: [1, 2] });
    expect(await cache.remember("k", 60, load)).toEqual({ rows: [1, 2] });
    expect(await cache.remember("k", 60, load)).toEqual({ rows: [1, 2] });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("returns copies, so callers can't change the cached value", async () => {
    await cache.set("k", { n: 1 }, 60);
    const first = await cache.get("k");
    first.n = 99;
    expect((await cache.get("k")).n).toBe(1);
  });

  it("expires entries", async () => {
    vi.useFakeTimers();
    await cache.set("k", 1, 10);
    vi.advanceTimersByTime(11000);
    expect(await cache.get("k")).toBeNull();
    vi.useRealTimers();
  });

  it("a tournament version bump makes all its cached reads stale", async () => {
    const load = vi.fn().mockResolvedValueOnce("old").mockResolvedValueOnce("new");
    expect(await cache.rememberForTournament(7, "standings", 60, load)).toBe("old");
    expect(await cache.rememberForTournament(7, "standings", 60, load)).toBe("old");
    await cache.bumpTournament(7);
    expect(await cache.rememberForTournament(7, "standings", 60, load)).toBe("new");
    // Other tournaments are untouched
    const other = vi.fn().mockResolvedValue("x");
    await cache.rememberForTournament(8, "standings", 60, other);
    await cache.bumpTournament(7);
    await cache.rememberForTournament(8, "standings", 60, other);
    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe("public cache headers", () => {
  const run = (headers) => {
    const res = { set: vi.fn(), vary: vi.fn() };
    const next = vi.fn();
    publicCache(15)({ headers }, res, next);
    return { res, next };
  };

  it("lets visitors share responses briefly", () => {
    const { res, next } = run({});
    expect(res.set).toHaveBeenCalledWith(
      "Cache-Control",
      "public, max-age=15, stale-while-revalidate=30",
    );
    expect(next).toHaveBeenCalled();
  });

  it("never shares signed-in responses", () => {
    const { res } = run({ authorization: "Bearer x" });
    expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  });
});

describe("rate limits", () => {
  it("recognises live polls (they have their own budget)", () => {
    expect(isLivePoll({ method: "GET", path: "/matches/abc/live" })).toBe(true);
    expect(isLivePoll({ method: "GET", path: "/matches/abc" })).toBe(false);
    expect(isLivePoll({ method: "POST", path: "/matches/abc/live" })).toBe(false);
  });
});

describe("search words", () => {
  it.each([
    ["Kopargaon", "+kopargaon*"],
    ["zephyr  shield", "+zephyr* +shield*"],
    ["The Cup of KFC", "+cup* +kfc*"],
    ["Ze", null],
    ['"drop"; table--', "+drop* +table*"],
  ])("%s → %s", (input, expected) => expect(toFulltextQuery(input)).toBe(expected));
});

describe("live clock on cached state", () => {
  it("adds the running minute and server time when sent", () => {
    const now = new Date("2026-12-01T10:10:30Z");
    const state = {
      period: MATCH_PERIOD.FIRST_HALF,
      periodStartedAt: "2026-12-01T10:00:00Z",
      events: [],
    };
    const sent = withClock(state, { halfMinutes: 20 }, now);
    expect(sent.minute).toBe(11);
    expect(sent.serverTime).toEqual(now);
    expect(state.minute).toBeUndefined();
  });
});

describe("nightly cleanup", () => {
  it("removes each kind of data with its own retention", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    const sessions = vi
      .spyOn(refreshTokenRepository, "deleteStaleRefreshTokens")
      .mockResolvedValue(2);
    const otps = vi.spyOn(otpRepository, "deleteOtpsCreatedBefore").mockResolvedValue(3);
    const invites = vi.spyOn(inviteRepository, "deleteFinishedInvites").mockResolvedValue(1);
    const notes = vi.spyOn(notificationRepository, "deleteOlderThan").mockResolvedValue(4);
    const devices = vi
      .spyOn(trustedDeviceRepository, "deleteExpiredTrustedDevices")
      .mockResolvedValue(5);
    const audits = vi.spyOn(auditRepository, "deleteAuditLogsBefore").mockResolvedValue(6);
    const removed = await maintenance.runCleanup({ now });
    expect(removed).toEqual({
      sessions: 2,
      otps: 3,
      invites: 1,
      notifications: 4,
      trustedDevices: 5,
      auditLogs: 6,
    });
    expect(devices.mock.calls[0][0]).toEqual(now);
    expect(audits.mock.calls[0][0]).toEqual(new Date(now - 730 * day));
    expect(sessions.mock.calls[0][0]).toEqual(new Date(now - 30 * day));
    expect(otps.mock.calls[0][0]).toEqual(new Date(now - 7 * day));
    expect(invites.mock.calls[0][0]).toEqual(new Date(now - 90 * day));
    expect(notes.mock.calls[0][0]).toEqual(new Date(now - 90 * day));
  });
});
