// Matches live right now, in every period of the clock, on several grounds at once. Everything
// is relative to the moment the seed runs: earlier today's results, live games whose clock shows
// the planned minute, and the next round kicking off shortly after.
const matchSchedule = require("../../../services/matchSchedule.service");
const { MATCH_PERIOD, MATCH_STATUS } = require("../../../constants/match.constants");
const { STAFF_ROLE, STAFF_STATUS } = require("../../../constants/team.constants");
const { createMatchPlayer } = require("../lib/matchPlayer");

const P = MATCH_PERIOD;

/**
 * Per tournament, by round name or match number:
 *   earlier     rounds already played today (kick-off `hoursAgo` hours ago)
 *   live        [period, minutes into the period] per match: in a half the clock shows
 *               (start of the half + that many minutes); in a break, minutes into the break
 *   later       rounds kicking off in `minutes` minutes
 *   reschedule  the organizer moves this match to now first (it couldn't be played on its date)
 */
const PLANS = {
  // Turf on 4 grounds: round 3 done this evening, round 4 on all 4 grounds, round 5 up next
  ongoingToday: {
    earlier: [{ round: "Round 3", hoursAgo: 2 }],
    live: {
      "Round 4": [
        [P.FIRST_HALF, 7],
        [P.HALF_TIME, 3],
        [P.SECOND_HALF, 9],
        [P.FULL_TIME, 2],
      ],
    },
    later: [{ round: "Round 5", minutes: 45 }],
  },
  // The 2nd semi-final was rained off on its date; replayed tonight and into extra time
  ongoingKnockout: {
    live: { 6: [[P.EXTRA_FIRST_HALF, 6]] },
    reschedule: [6],
  },
  // Both semi-finals tonight, side by side on two grounds, both still level after 90
  ongoingStreaming: {
    live: { 13: [[P.EXTRA_SECOND_HALF, 3]], 14: [[P.EXTRA_HALF_TIME, 1]] },
  },
};

const floorTo = (date, minutes) => {
  const step = minutes * 60 * 1000;
  return new Date(Math.floor(date.getTime() / step) * step);
};
const ceilTo = (date, minutes) => {
  const step = minutes * 60 * 1000;
  return new Date(Math.ceil(date.getTime() / step) * step);
};

const run = async (ctx) => {
  const { models, time } = ctx;
  const { Match, GameFormat, User } = models;
  const player = createMatchPlayer(ctx);
  const summary = { "earlier today": 0, "live now": [], "kicking off soon": 0 };

  for (const [key, plan] of Object.entries(PLANS)) {
    const { tournament, organizer, staff } = ctx.tournaments[key];
    await tournament.reload({ include: [{ model: GameFormat, as: "gameFormat" }] });
    const gameFormat = tournament.gameFormat;
    const settings = player.settingsOf(tournament, gameFormat);
    const organizerUser = await User.findByPk(organizer.id);
    const scorerStaff = staff.find(
      (s) => s.row.staffRole === STAFF_ROLE.SCORER && s.row.status === STAFF_STATUS.ACTIVE,
    );
    const scorer = scorerStaff ? await User.findByPk(scorerStaff.user.id) : organizerUser;
    const matches = await Match.findAll({
      where: { tournamentId: tournament.id, status: MATCH_STATUS.SCHEDULED },
      order: [["matchNumber", "ASC"]],
    });
    const select = (ref) =>
      matches.filter((m) =>
        typeof ref === "number" ? m.matchNumber === ref : m.roundName === ref,
      );

    // ---------- earlier today ----------
    for (const { round, hoursAgo } of plan.earlier ?? []) {
      const kickoff = floorTo(time.ago(hoursAgo * 60), 15);
      for (const match of select(round)) {
        await match.update({ scheduledAt: kickoff });
        await player.play({ match, tournament, actor: scorer, manager: organizerUser, gameFormat });
        summary["earlier today"] += 1;
      }
    }

    // ---------- live now ----------
    const base = {
      [P.FIRST_HALF]: 0,
      [P.SECOND_HALF]: settings.halfMinutes,
      [P.EXTRA_FIRST_HALF]: 2 * settings.halfMinutes,
      [P.EXTRA_SECOND_HALF]: 2 * settings.halfMinutes + settings.extraTimeHalfMinutes,
    };
    for (const [ref, states] of Object.entries(plan.live ?? {})) {
      const targets = select(Number.isNaN(Number(ref)) ? ref : Number(ref));
      for (const [index, match] of targets.entries()) {
        const [period, into] = states[index % states.length];
        const minute = period in base ? base[period] + into : into;
        const reschedule = plan.reschedule?.includes(match.matchNumber);
        await player.playLive({
          match,
          tournament,
          actor: scorer,
          gameFormat,
          period,
          minute,
          beforeKickoff: async (kickoff) => {
            // Kicked off a few minutes after the time on the fixture
            const scheduledAt = floorTo(kickoff, 5);
            if (reschedule) {
              // Called off on the original evening (waterlogged ground), moved to tonight
              ctx.jobs.setClock(new Date(match.scheduledAt.getTime() - 30 * time.MINUTE));
              await matchSchedule.updateMatch(organizerUser, match.uuid, { scheduledAt });
            } else {
              await match.update({ scheduledAt });
            }
          },
        });
        const label = Object.keys(P)
          .find((k) => P[k] === period)
          .toLowerCase();
        const clock = period in base ? `${minute}'` : `${into} min into the break`;
        summary["live now"].push(`${tournament.name} #${match.matchNumber} ${label} ${clock}`);
      }
    }

    // ---------- kicking off soon ----------
    for (const { round, minutes } of plan.later ?? []) {
      for (const match of select(round)) {
        await match.update({ scheduledAt: ceilTo(time.fromNow(minutes), 15) });
        summary["kicking off soon"] += 1;
      }
    }
  }

  const [byPeriod] = await ctx.sequelize.query(
    "SELECT period, COUNT(*) n FROM matches WHERE status = ? GROUP BY period ORDER BY period",
    { replacements: [MATCH_STATUS.LIVE] },
  );
  return {
    "earlier today": summary["earlier today"],
    "kicking off soon": summary["kicking off soon"],
    "live by period": byPeriod.map((r) => `${r.period}: ${r.n}`).join(", "),
    "live now": `\n    ${summary["live now"].join("\n    ")}`,
  };
};

module.exports = {
  name: "live",
  description: "matches live right now in every period, today's earlier and upcoming games",
  run,
};
