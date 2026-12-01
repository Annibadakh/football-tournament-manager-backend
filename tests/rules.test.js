import crypto from "crypto";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const ml = require("../utils/matchLogic");
const access = require("../services/tournamentAccess.service");
const tournamentRepository = require("../repositories/tournament.repository");
const liveRepository = require("../repositories/live.repository");
const paymentService = require("../services/payment.service");
const paymentRepository = require("../repositories/payment.repository");
const teamRepository = require("../repositories/team.repository");
const teamService = require("../services/team.service");
const notificationService = require("../services/notification.service");
const { sequelize } = require("../models");
const { ACCOUNT_ROLE } = require("../constants/user.constants");
const { TOURNAMENT_STATUS } = require("../constants/tournament.constants");
const { MATCH_STATUS } = require("../constants/match.constants");
const { TEAM_STATUS } = require("../constants/team.constants");
const { PAYMENT_STATUS } = require("../constants/payment.constants");

afterEach(() => vi.restoreAllMocks());

// ---------- points & standings ----------

describe("standings rules", () => {
  const teams = ["Akole", "Bhor", "Chas", "Daund", "Erandol"].map((name, i) => ({
    id: i + 1,
    name,
  }));
  let minute = 0;
  const result = (home, away, hs, as, extra = {}) => {
    minute += 1;
    return {
      homeTeamId: home,
      awayTeamId: away,
      homeScore: hs,
      awayScore: as,
      status: MATCH_STATUS.COMPLETED,
      winnerTeamId: hs > as ? home : as > hs ? away : null,
      endedAt: new Date(2027, 0, 1, 10, minute),
      ...extra,
    };
  };
  const row = (table, id) => table.find((r) => r.team.id === id);

  it("uses the tournament's own points (e.g. 2 for a win, 1 for a loss)", () => {
    const table = ml.computeStandings(teams.slice(0, 2), [result(1, 2, 1, 0), result(2, 1, 1, 1)], {
      win: 2,
      draw: 1,
      loss: 1,
    });
    expect(row(table, 1).points).toBe(3);
    expect(row(table, 2).points).toBe(2);
  });

  it("counts a forfeit like a walkover: 3–0 to the awarded team, a loss for the other", () => {
    const table = ml.computeStandings(
      teams.slice(0, 2),
      [{ homeTeamId: 1, awayTeamId: 2, status: MATCH_STATUS.FORFEIT, winnerTeamId: 1 }],
      { win: 3, draw: 1, loss: 0 },
    );
    expect(row(table, 1)).toMatchObject({ won: 1, goalsFor: 3, goalsAgainst: 0, points: 3 });
    expect(row(table, 2)).toMatchObject({ lost: 1, goalsFor: 0, goalsAgainst: 3, points: 0 });
  });

  it("a three-way tie level on head-to-head too falls back to name order", () => {
    // Each beats Daund 1-0 and the three go round in a circle 1-0: all level on everything
    const table = ml.computeStandings(
      teams.slice(0, 4),
      [
        result(1, 4, 1, 0),
        result(2, 4, 1, 0),
        result(3, 4, 1, 0),
        result(1, 2, 1, 0),
        result(2, 3, 1, 0),
        result(3, 1, 1, 0),
      ],
      { win: 3, draw: 1, loss: 0 },
    );
    const top3 = table.slice(0, 3);
    // All three: 6 points, GD +1, GF 2, and 3 points each head-to-head → name order
    expect(new Set(top3.map((r) => r.points))).toEqual(new Set([6]));
    expect(top3.map((r) => r.team.name)).toEqual(["Akole", "Bhor", "Chas"]);
    expect(table[3].team.name).toBe("Daund");
  });

  it("keeps only the last five results in the form guide, oldest first", () => {
    const matches = [2, 3, 4, 5, 2, 3].map((opponent, i) =>
      result(1, opponent, i % 2 ? 0 : 1, i % 2 ? 1 : 0),
    );
    const table = ml.computeStandings(teams, matches, { win: 3, draw: 1, loss: 0 });
    expect(row(table, 1).form).toEqual(["L", "W", "L", "W", "L"]);
    expect(row(table, 1).played).toBe(6);
  });

  it("gives teams with no matches yet a 0 row, in name order", () => {
    const table = ml.computeStandings(teams.slice(0, 3), [], { win: 3, draw: 1, loss: 0 });
    expect(table.map((r) => [r.team.name, r.points, r.position])).toEqual([
      ["Akole", 0, 1],
      ["Bhor", 0, 2],
      ["Chas", 0, 3],
    ]);
  });
});

// ---------- permissions ----------

describe("who can manage, see and score a tournament", () => {
  const superadmin = { id: 1, accountRole: ACCOUNT_ROLE.SUPERADMIN };
  const admin = { id: 2, accountRole: ACCOUNT_ROLE.ADMIN };
  const organizer = { id: 3, accountRole: ACCOUNT_ROLE.ORGANIZER };
  const otherOrganizer = { id: 4, accountRole: ACCOUNT_ROLE.ORGANIZER };
  const player = { id: 5, accountRole: ACCOUNT_ROLE.MEMBER };
  const tournament = (status) => ({ id: 10, organizerId: 3, status });

  it("lets admins manage every tournament and organizers only their own", () => {
    const t = tournament(TOURNAMENT_STATUS.ONGOING);
    expect(
      [superadmin, admin, organizer, otherOrganizer, player, null].map((user) =>
        access.canManageTournament(user, t),
      ),
    ).toEqual([true, true, true, false, false, false]);
  });

  it("hides drafts from everyone who can't manage them", async () => {
    const draft = tournament(TOURNAMENT_STATUS.DRAFT);
    vi.spyOn(tournamentRepository, "findTournamentByUuidOrSlug").mockResolvedValue(draft);
    await expect(access.findViewableTournament(null, "x")).rejects.toMatchObject({ status: 404 });
    await expect(access.findViewableTournament(player, "x")).rejects.toMatchObject({
      status: 404,
    });
    await expect(access.findViewableTournament(otherOrganizer, "x")).rejects.toMatchObject({
      status: 404,
    });
    await expect(access.findViewableTournament(organizer, "x")).resolves.toBe(draft);
    await expect(access.findViewableTournament(admin, "x")).resolves.toBe(draft);
  });

  it("shows open, ongoing, completed and cancelled tournaments to everyone", () => {
    for (const status of [
      TOURNAMENT_STATUS.REGISTRATION_OPEN,
      TOURNAMENT_STATUS.ONGOING,
      TOURNAMENT_STATUS.COMPLETED,
      TOURNAMENT_STATUS.CANCELLED,
    ])
      expect(access.assertViewable(null, tournament(status))).toBeTruthy();
  });

  it("refuses to let another organizer manage it (403, not 404)", async () => {
    vi.spyOn(tournamentRepository, "findTournamentByUuidOrSlug").mockResolvedValue(
      tournament(TOURNAMENT_STATUS.ONGOING),
    );
    await expect(access.findManageableTournament(otherOrganizer, "x")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("lets the organizer, admins and active scorers score; nobody else", async () => {
    const t = tournament(TOURNAMENT_STATUS.ONGOING);
    const isScorer = vi
      .spyOn(liveRepository, "isActiveScorer")
      .mockImplementation(async (tournamentId, userId) => userId === player.id);
    expect(await access.canScore(organizer, t)).toBe(true);
    expect(await access.canScore(admin, t)).toBe(true);
    expect(await access.canScore(player, t)).toBe(true);
    expect(await access.canScore(otherOrganizer, t)).toBe(false);
    expect(await access.canScore(null, t)).toBe(false);
    expect(isScorer).toHaveBeenCalledWith(10, player.id);
  });
});

// ---------- payments ----------

describe("payment rules", () => {
  const sign = (body) =>
    crypto.createHmac("sha256", "test-webhook-secret").update(body).digest("hex");
  const webhook = (event, entity) => {
    const body = Buffer.from(JSON.stringify({ event, payload: { payment: { entity } } }));
    return paymentService.handleWebhook(body, sign(body));
  };
  const fakeTransaction = { LOCK: { UPDATE: "UPDATE" }, afterCommit: vi.fn() };
  const payment = (overrides = {}) => ({
    id: 7,
    uuid: "p-7",
    teamId: 3,
    status: PAYMENT_STATUS.CREATED,
    amount: "1536.00",
    ...overrides,
  });
  const team = (status) => ({
    id: 3,
    uuid: "t-3",
    name: "Akole FC",
    status,
    captainUserId: 9,
    tournament: { organizerId: 2, name: "Winter Cup", entryFee: "1500.00", status: 2 },
  });

  beforeEach(() => {
    vi.spyOn(sequelize, "transaction").mockImplementation(async (fn) => fn(fakeTransaction));
    vi.spyOn(notificationService, "notifyAfterCommit").mockImplementation(() => {});
  });

  it("a captured payment confirms a team that was waiting to pay", async () => {
    vi.spyOn(paymentRepository, "findPaymentByOrderId").mockResolvedValue(payment());
    vi.spyOn(teamRepository, "findTeamById").mockResolvedValue(team(TEAM_STATUS.AWAITING_PAYMENT));
    const updateTeam = vi.spyOn(teamRepository, "updateTeam").mockResolvedValue();
    const updatePayment = vi.spyOn(paymentRepository, "updatePayment").mockResolvedValue();
    await webhook("payment.captured", { id: "pay_1", order_id: "order_1", amount: 153600 });
    expect(updateTeam.mock.calls[0][1].status).toBe(TEAM_STATUS.CONFIRMED);
    expect(updatePayment.mock.calls[0][1]).toMatchObject({
      status: PAYMENT_STATUS.PAID,
      gatewayPaymentId: "pay_1",
    });
    expect(updatePayment.mock.calls[0][1].receiptNumber).toMatch(/^[A-Z]+-\d{4}-000007$/);
  });

  it("money that arrives after the team was confirmed another way is marked for refund", async () => {
    vi.spyOn(paymentRepository, "findPaymentByOrderId").mockResolvedValue(payment());
    vi.spyOn(teamRepository, "findTeamById").mockResolvedValue(team(TEAM_STATUS.CONFIRMED));
    const updateTeam = vi.spyOn(teamRepository, "updateTeam").mockResolvedValue();
    const updatePayment = vi.spyOn(paymentRepository, "updatePayment").mockResolvedValue();
    await webhook("order.paid", { id: "pay_2", order_id: "order_1", amount: 153600 });
    expect(updateTeam).not.toHaveBeenCalled();
    expect(updatePayment.mock.calls[0][1].status).toBe(PAYMENT_STATUS.REFUND_DUE);
  });

  it("is safe to receive twice, and ignores a wrong amount", async () => {
    const updatePayment = vi.spyOn(paymentRepository, "updatePayment").mockResolvedValue();
    vi.spyOn(paymentRepository, "findPaymentByOrderId")
      .mockResolvedValueOnce(payment({ status: PAYMENT_STATUS.PAID }))
      .mockResolvedValueOnce(payment());
    await webhook("payment.captured", { id: "pay_1", order_id: "order_1", amount: 153600 });
    await webhook("payment.captured", { id: "pay_1", order_id: "order_1", amount: 100 });
    expect(updatePayment).not.toHaveBeenCalled();
  });

  it("rejects a forged webhook", async () => {
    await expect(
      paymentService.handleWebhook(Buffer.from("{}"), "bad-signature"),
    ).rejects.toMatchObject({ status: 400 });
  });

  describe("starting an online payment", () => {
    const captain = { id: 9, accountRole: ACCOUNT_ROLE.MEMBER };
    const stranger = { id: 10, accountRole: ACCOUNT_ROLE.MEMBER };
    const start = (user, teamValue) => {
      vi.spyOn(teamService, "findTeam").mockResolvedValue(teamValue);
      return paymentService.createPaymentOrder(user, "t-3");
    };

    it("only the captain can pay", async () => {
      await expect(start(stranger, team(TEAM_STATUS.AWAITING_PAYMENT))).rejects.toMatchObject({
        status: 403,
      });
    });

    it("only teams waiting for payment", async () => {
      await expect(start(captain, team(TEAM_STATUS.CONFIRMED))).rejects.toMatchObject({
        status: 409,
      });
    });

    it("not once the tournament has started, and not for free entry", async () => {
      const started = team(TEAM_STATUS.AWAITING_PAYMENT);
      started.tournament.status = TOURNAMENT_STATUS.ONGOING;
      await expect(start(captain, started)).rejects.toMatchObject({ status: 400 });
      const free = team(TEAM_STATUS.AWAITING_PAYMENT);
      free.tournament.entryFee = "0.00";
      await expect(start(captain, free)).rejects.toMatchObject({ status: 400 });
    });
  });
});

describe("head-to-head decides a real tie", () => {
  it("puts the winner of the match between two level teams first", () => {
    const t = [
      { id: 1, name: "Zirakpur" },
      { id: 2, name: "Ambad" },
      { id: 3, name: "Baner" },
    ];
    const m = (home, away, hs, as, n) => ({
      homeTeamId: home,
      awayTeamId: away,
      homeScore: hs,
      awayScore: as,
      status: MATCH_STATUS.COMPLETED,
      winnerTeamId: hs > as ? home : as > hs ? away : null,
      endedAt: new Date(2027, 0, 1, 10, n),
    });
    // Zirakpur and Ambad: 3 points, GD 0, GF 2 each; Zirakpur beat Ambad
    const table = ml.computeStandings(t, [m(1, 2, 2, 1, 1), m(3, 1, 1, 0, 2), m(2, 3, 1, 0, 3)], {
      win: 3,
      draw: 1,
      loss: 0,
    });
    expect(table.map((r) => r.team.name)).toEqual(["Zirakpur", "Ambad", "Baner"]);
  });
});
