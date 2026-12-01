import { createRequire } from "module";
import request from "supertest";

const require = createRequire(import.meta.url);
const app = require("../app");
const { addJob, registerHandler } = require("../jobs/queue");
const notificationService = require("../services/notification.service");
const notificationRepository = require("../repositories/notification.repository");
const matchRepository = require("../repositories/match.repository");
const emailService = require("../services/email.service");
const realtime = require("../services/realtime.service");
const { formatKickoff } = require("../utils/date");
const {
  listNotificationsQuerySchema,
  notificationSettingsSchema,
} = require("../validations/notification.schema");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { MATCH_STATUS } = require("../constants/match.constants");
const { NOTIFICATION_TYPE, EMAIL_GROUP } = require("../constants/notification.constants");

const user = (overrides = {}) => ({
  id: 1,
  uuid: "u-1",
  fullName: "Asha",
  email: "asha@maidaan.test",
  accountStatus: ACCOUNT_STATUS.VERIFIED,
  emailMatchUpdates: true,
  emailTeamUpdates: true,
  emailAwardUpdates: true,
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("job queue without Redis", () => {
  it("runs the handler in this process after the request", async () => {
    const seen = [];
    registerHandler("notify", "test-job", (data) => seen.push(data));
    await addJob("notify", "test-job", { n: 1 });
    expect(seen).toEqual([]); // not inside the caller's await
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(seen).toEqual([{ n: 1 }]);
  });

  it("runs delayed jobs after their delay", async () => {
    vi.useFakeTimers();
    const seen = [];
    registerHandler("notify", "delayed-job", (data) => seen.push(data));
    await addJob("notify", "delayed-job", { n: 2 }, { delay: 60000 });
    await vi.advanceTimersByTimeAsync(59000);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toEqual([{ n: 2 }]);
  });

  it("never throws into the caller when a job fails", async () => {
    registerHandler("notify", "failing-job", () => {
      throw new Error("boom");
    });
    await expect(addJob("notify", "failing-job", {})).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
});

describe("who gets an email", () => {
  const { wantsEmail } = notificationService;

  it("sends optional emails only for types that have an email group", () => {
    expect(wantsEmail(user(), NOTIFICATION_TYPE.MATCH_RESCHEDULED)).toBe(true);
    expect(wantsEmail(user(), NOTIFICATION_TYPE.AWARD_WON)).toBe(true);
    expect(wantsEmail(user(), NOTIFICATION_TYPE.TEAM_REQUEST_RECEIVED)).toBe(true);
    // In-app only
    expect(wantsEmail(user(), NOTIFICATION_TYPE.CARD_NOTICE)).toBe(false);
    expect(wantsEmail(user(), NOTIFICATION_TYPE.PAYMENT_RECEIVED)).toBe(false);
    expect(wantsEmail(user(), NOTIFICATION_TYPE.MATCH_REMINDER)).toBe(false);
  });

  it("respects each group's switch", () => {
    const noMatches = user({ [EMAIL_GROUP.MATCHES]: false });
    expect(wantsEmail(noMatches, NOTIFICATION_TYPE.MATCH_CANCELLED)).toBe(false);
    expect(wantsEmail(noMatches, NOTIFICATION_TYPE.AWARD_WON)).toBe(true);
    expect(wantsEmail(user({ [EMAIL_GROUP.AWARDS]: false }), NOTIFICATION_TYPE.AWARD_WON)).toBe(
      false,
    );
  });

  it("emails verified accounts only", () => {
    const guest = user({ accountStatus: ACCOUNT_STATUS.GUEST });
    expect(wantsEmail(guest, NOTIFICATION_TYPE.FIXTURES_PUBLISHED)).toBe(false);
  });
});

describe("delivering a notification", () => {
  it("stores a row per recipient, pushes it live and emails those who opted in", async () => {
    const recipients = [
      user(),
      user({ id: 2, uuid: "u-2", [EMAIL_GROUP.MATCHES]: false }),
      user({ id: 3, uuid: "u-3", accountStatus: ACCOUNT_STATUS.BLOCKED }),
    ];
    vi.spyOn(notificationRepository, "findRecipients").mockResolvedValue(recipients);
    const create = vi
      .spyOn(notificationRepository, "createNotifications")
      .mockImplementation(async (rows) =>
        rows.map((row, index) => ({ ...row, uuid: `n-${index}`, readAt: null })),
      );
    const emit = vi.spyOn(realtime, "emitToUser").mockImplementation(() => {});
    const email = vi.spyOn(emailService, "queueEmail").mockResolvedValue();

    const count = await notificationService.deliver({
      type: NOTIFICATION_TYPE.MATCH_RESCHEDULED,
      userIds: [1, 2, 3],
      title: "Match updated",
      body: "Now Sat 6 Dec",
      link: "/matches/m-1",
    });

    expect(count).toBe(2); // blocked account skipped
    expect(create.mock.calls[0][0].map((row) => row.userId)).toEqual([1, 2]);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls[0][0]).toBe("u-1");
    expect(email).toHaveBeenCalledTimes(1);
    expect(email.mock.calls[0][0].to).toBe("asha@maidaan.test");
    expect(email.mock.calls[0][0].text).toContain("/matches/m-1");
  });

  it("skips the person who caused the event and duplicate ids", async () => {
    vi.useFakeTimers();
    const deliver = vi.spyOn(notificationRepository, "findRecipients").mockResolvedValue([]);
    await notificationService.notify({
      type: NOTIFICATION_TYPE.RESULT_DECLARED,
      userIds: [5, 5, 6, null],
      excludeUserId: 6,
      title: "Full time",
    });
    await vi.runAllTimersAsync();
    expect(deliver).toHaveBeenCalledWith([5]);
  });
});

describe("kick-off reminders", () => {
  const match = (overrides = {}) => ({
    id: 9,
    uuid: "m-9",
    matchNumber: 4,
    status: MATCH_STATUS.SCHEDULED,
    scheduledAt: new Date("2026-12-06T11:00:00Z"),
    homeTeamId: 1,
    awayTeamId: 2,
    tournamentId: 3,
    homeTeam: { name: "Kopargaon FC" },
    awayTeam: { name: "Shirdi United" },
    tournament: { name: "Winter Cup" },
    ground: { name: "Main ground" },
    ...overrides,
  });

  it("fires 60 minutes before kick-off", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-06T08:00:00Z") });
    const reminder = vi.spyOn(matchRepository, "findMatchById").mockResolvedValue(match());
    await notificationService.scheduleMatchReminder(match());
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000 - 1000); // 10:59:59
    expect(reminder).not.toHaveBeenCalled();
    vi.spyOn(notificationRepository, "findSquadUserIds").mockResolvedValue([]);
    vi.spyOn(notificationRepository, "findStaffUserIds").mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reminder).toHaveBeenCalledWith(9);
  });

  it("does nothing when the time changed, or the match is over or cancelled", async () => {
    const send = vi.spyOn(notificationRepository, "findRecipients");
    const due = new Date("2026-12-06T11:00:00Z").getTime();
    for (const changed of [
      match({ scheduledAt: new Date("2026-12-06T12:00:00Z") }),
      match({ status: MATCH_STATUS.CANCELLED }),
      match({ status: MATCH_STATUS.LIVE }),
      match({ awayTeamId: null }),
      null,
    ]) {
      vi.spyOn(matchRepository, "findMatchById").mockResolvedValueOnce(changed);
      expect(await notificationService.sendMatchReminder({ matchId: 9, scheduledAt: due })).toBe(0);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("isn't scheduled for matches without a time or already within the hour", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-06T10:30:00Z") });
    const find = vi.spyOn(matchRepository, "findMatchById");
    await notificationService.scheduleMatchReminder(match());
    await notificationService.scheduleMatchReminder(match({ scheduledAt: null }));
    await vi.runAllTimersAsync();
    expect(find).not.toHaveBeenCalled();
  });
});

describe("validation and access", () => {
  it("parses the list query", () => {
    expect(listNotificationsQuerySchema.parse({ unreadOnly: "true" })).toEqual({
      page: 1,
      pageSize: 20,
      unreadOnly: true,
    });
    expect(listNotificationsQuerySchema.safeParse({ pageSize: "500" }).success).toBe(false);
  });

  it("accepts only the three email switches", () => {
    expect(notificationSettingsSchema.safeParse({ emailMatchUpdates: false }).success).toBe(true);
    expect(notificationSettingsSchema.safeParse({}).success).toBe(false);
    expect(notificationSettingsSchema.safeParse({ accountRole: 1 }).success).toBe(false);
  });

  it("formats kick-off times in Indian time", () => {
    expect(formatKickoff("2026-12-06T11:00:00Z")).toBe("Sun 6 Dec, 4:30 pm");
  });

  it("requires a login", async () => {
    const res = await request(app).get("/api/v1/notifications/unread-count");
    expect(res.status).toBe(401);
    const settings = await request(app).get("/api/v1/me/notification-settings");
    expect(settings.status).toBe(401);
  });
});
