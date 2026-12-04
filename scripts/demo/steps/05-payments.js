// Entry-fee payments for every team that needs one: online (Razorpay) paid, started but unpaid,
// failed; offline in every mode; and "refund due" for money that arrived too late
const { computeCharges } = require("../../../services/payment.service");
const { TEAM_STATUS } = require("../../../constants/team.constants");
const { ACCOUNT_STATUS } = require("../../../constants/user.constants");
const {
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  OFFLINE_PAYMENT_MODE,
  PAYMENT_RULES,
} = require("../../../constants/payment.constants");
const { APP_TIMEZONE } = require("../../../constants/common.constants");

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const OFFLINE_MODES = ["CASH", "UPI", "BANK_TRANSFER", "OTHER"];
const FAILURES = [
  "Payment failed: the bank declined the transaction",
  "Payment cancelled by the user",
  "Payment failed: UPI request expired",
];

const receiptNumberFor = (id, paidAt) => {
  const year = paidAt.toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE }).slice(0, 4);
  return `${PAYMENT_RULES.RECEIPT_PREFIX}-${year}-${String(id).padStart(6, "0")}`;
};

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { Payment } = models;
  const gatewayId = (prefix) =>
    `${prefix}_${Array.from({ length: 14 }, () => random.pick(BASE62.split(""))).join("")}`;
  const offlineReference = (mode, organizer) =>
    ({
      CASH: random.chance(0.5) ? `Paid at the ground to ${organizer.fullName}` : null,
      UPI: `UPI ref ${random.int(100000, 999999)}${random.int(100000, 999999)}`,
      BANK_TRANSFER: `NEFT N${random.int(1000000000, 1999999999)}`,
      OTHER: `Cheque no. 00${random.int(1000, 9999)}`,
    })[mode];

  let modeIndex = 0;
  const counts = {};
  const count = (label) => {
    counts[label] = (counts[label] ?? 0) + 1;
  };

  const save = async (values) => {
    const payment = await Payment.create({ currency: PAYMENT_RULES.CURRENCY, ...values });
    if ([PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUND_DUE].includes(values.status)) {
      await payment.update({ receiptNumber: receiptNumberFor(payment.id, values.paidAt) });
    }
    return payment;
  };

  const online = ({ team, tournament, captain, status, paidAt, startedAt, failureReason }) => {
    const charges = computeCharges(tournament.entryFee);
    const paid = status !== PAYMENT_STATUS.CREATED;
    return save({
      teamId: team.id,
      tournamentId: tournament.id,
      method: PAYMENT_METHOD.ONLINE,
      status,
      entryFee: (charges.entryFeePaise / 100).toFixed(2),
      convenienceFee: (charges.convenienceFeePaise / 100).toFixed(2),
      amount: (charges.totalPaise / 100).toFixed(2),
      gatewayOrderId: gatewayId("order"),
      gatewayPaymentId: paid ? gatewayId("pay") : null,
      failureReason: failureReason ?? null,
      paidByUserId: captain.id,
      paidAt: paid ? paidAt : null,
      createdAt: startedAt ?? paidAt ?? time.ago(120),
    });
  };

  const offline = ({ team, tournament, captain, organizer, paidAt }) => {
    const mode = OFFLINE_MODES[modeIndex % OFFLINE_MODES.length];
    modeIndex += 1;
    count(`offline ${mode.toLowerCase().replace("_", " ")}`);
    return save({
      teamId: team.id,
      tournamentId: tournament.id,
      method: PAYMENT_METHOD.OFFLINE,
      status: PAYMENT_STATUS.PAID,
      offlineMode: OFFLINE_PAYMENT_MODE[mode],
      reference: offlineReference(mode, organizer),
      entryFee: Number(tournament.entryFee).toFixed(2),
      convenienceFee: "0.00",
      amount: Number(tournament.entryFee).toFixed(2),
      paidByUserId: captain.id,
      recordedByUserId: organizer.id,
      paidAt,
      createdAt: paidAt,
    });
  };

  let awaitingIndex = 0;
  for (const [tournamentKey, teams] of Object.entries(ctx.teams)) {
    const { tournament, organizer } = ctx.tournaments[tournamentKey];
    if (!Number(tournament.entryFee)) {
      count("free tournaments (no payments)");
      continue;
    }
    for (const [index, { team, captain }] of teams.entries()) {
      const captainUser = captain.user;
      const decidedAt = team.confirmedAt ?? team.reviewedAt ?? time.ago(600);
      const args = { team, tournament, captain: captainUser, organizer };

      if (team.status === TEAM_STATUS.CONFIRMED) {
        // Most pay online; every third team paid the organizer instead (modes in turn)
        // (a guest captain can't log in, so their team always paid offline)
        if (index % 3 === 1 || captainUser.accountStatus === ACCOUNT_STATUS.GUEST) {
          await offline({ ...args, paidAt: team.confirmedAt });
        } else {
          // Some first failed at checkout and paid on a retry (same order, failure cleared)
          await online({
            ...args,
            status: PAYMENT_STATUS.PAID,
            paidAt: team.confirmedAt,
            startedAt: new Date(team.confirmedAt.getTime() - random.int(2, 90) * time.MINUTE),
          });
          count("online paid");
        }
        continue;
      }

      if (team.status === TEAM_STATUS.AWAITING_PAYMENT) {
        // In turn: not started, checkout started but unpaid, checkout failed
        const kind = awaitingIndex % 3;
        awaitingIndex += 1;
        if (kind === 0) {
          count("awaiting payment, not started");
          continue;
        }
        await online({
          ...args,
          status: PAYMENT_STATUS.CREATED,
          startedAt: time.ago(random.int(30, 2000)),
          failureReason: kind === 2 ? random.pick(FAILURES) : null,
        });
        count(kind === 2 ? "online failed (awaiting retry)" : "online started, unpaid");
        continue;
      }

      // Money that arrived after the team had left: refund due
      if ([TEAM_STATUS.WITHDRAWN, TEAM_STATUS.REMOVED].includes(team.status)) {
        await online({
          ...args,
          status: PAYMENT_STATUS.REFUND_DUE,
          paidAt: new Date(decidedAt.getTime() + 2 * time.HOUR),
          startedAt: new Date(decidedAt.getTime() - time.DAY),
        });
        count("refund due (paid after leaving)");
      }
    }
  }

  // A team that paid offline and then also online: the second payment is refund due
  const doublePaid = ctx.teams.openMixed.find(
    ({ team }, index) => team.status === TEAM_STATUS.CONFIRMED && index % 3 === 1,
  );
  if (doublePaid) {
    const { tournament } = ctx.tournaments.openMixed;
    await online({
      team: doublePaid.team,
      tournament,
      captain: doublePaid.captain.user,
      status: PAYMENT_STATUS.REFUND_DUE,
      paidAt: new Date(doublePaid.team.confirmedAt.getTime() + 3 * time.HOUR),
      startedAt: new Date(doublePaid.team.confirmedAt.getTime() - time.HOUR),
    });
    count("refund due (paid twice)");
  }

  const [totals] = await ctx.sequelize.query(
    "SELECT COUNT(*) n, SUM(CASE WHEN status = 2 THEN amount ELSE 0 END) collected FROM payments",
  );
  return {
    ...counts,
    "payments in total": totals[0].n,
    "collected (paid)": `₹${Number(totals[0].collected).toLocaleString("en-IN")}`,
  };
};

module.exports = {
  name: "payments",
  description: "online/offline payments in every state, refunds due",
  run,
};
