// Fixtures from the app's own generator (groups, round robins, brackets with placeholders),
// kick-off times spread over each tournament's dates, and every finished result played through
// the live-scoring service. Today's matches in ongoing tournaments are left for the live step.
const { Op } = require("sequelize");
const fixtureService = require("../../../services/fixture.service");
const live = require("../../../services/live.service");
const { matchSettingsOf, durationOf } = require("../../../services/fixtureCommon.service");
const { TOURNAMENT_STATUS, TOURNAMENT_FORMAT } = require("../../../constants/tournament.constants");
const { MATCH_STATUS, MATCH_EVENT_TYPE } = require("../../../constants/match.constants");
const { STAFF_ROLE, STAFF_STATUS } = require("../../../constants/team.constants");
const { createMatchPlayer } = require("../lib/matchPlayer");

/**
 * Per tournament:
 *   groups / qualifiers  group draw (group formats)
 *   legs, thirdPlace     fixture options
 *   roundDays            day offset of each round (default: spread from start to end date)
 *   maxPlayed            stop after this many results (a knockout left mid-way)
 *   outcomes             { n: outcome } for the n-th result (0-based)
 *   reopen               index of a result an admin reopens and corrects
 *   cancelRest           cancel what's left after maxPlayed (tournament called off)
 */
const PLANS = {
  ongoingLeague: { outcomes: { 2: "walkover", 5: "cancelled", 8: "forfeit" }, reopen: 1 },
  ongoingKnockout: {
    thirdPlace: true,
    roundDays: [-6, -4, 1],
    maxPlayed: 5,
    outcomes: { 1: "penalties", 2: "extraTime" },
  },
  ongoingStreaming: { groups: 2, qualifiers: 2, roundDays: [-4, -3, -2, 0, 2] },
  ongoingGroups: { groups: 2, legs: 2 },
  ongoingToday: { roundDays: [-1, -1, 0, 0, 0, 1, 1] },
  ongoingKerala: { roundDays: [-2, 2, 5] },
  completedRecent: { thirdPlace: true, outcomes: { 3: "penalties", 5: "extraTime" } },
  completedOld: { outcomes: { 4: "walkover" } },
  completedGroups: { groups: 2, qualifiers: 2, thirdPlace: true, outcomes: { 13: "penalties" } },
  completedKolkata: {},
  completedBlockedOrganizer: { groups: 2 },
  cancelledOngoing: { maxPlayed: 4, outcomes: { 0: "tie" }, cancelRest: true },
};

const GROUP_FORMATS = [TOURNAMENT_FORMAT.GROUP_LEAGUE, TOURNAMENT_FORMAT.GROUP_KNOCKOUT];
const REOPEN_REASON =
  "Goal was credited to the wrong team; corrected after checking the match video.";

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { Match, GameFormat } = models;
  const { personas } = ctx.users;
  const player = createMatchPlayer(ctx);
  const totals = { matches: 0, played: 0, byStatus: {}, decidedBy: {} };
  ctx.matches = {};

  for (const [key, plan] of Object.entries(PLANS)) {
    const { def, tournament, organizer, staff, grounds } = ctx.tournaments[key];
    const finalStatus = tournament.status;
    // Fixtures and scoring need a running tournament; closed ones are set back at the end
    if (finalStatus !== TOURNAMENT_STATUS.ONGOING) {
      await tournament.update({ status: TOURNAMENT_STATUS.ONGOING });
    }
    const organizerUser = await models.User.findByPk(organizer.id);
    const scorerStaff = staff.find(
      (s) => s.row.staffRole === STAFF_ROLE.SCORER && s.row.status === STAFF_STATUS.ACTIVE,
    );
    const scorer = scorerStaff ? await models.User.findByPk(scorerStaff.user.id) : organizerUser;

    // ---------- fixtures (the app's generator) ----------
    if (GROUP_FORMATS.includes(tournament.tournamentFormat)) {
      await fixtureService.drawGroups(organizerUser, tournament.uuid, {
        groupsCount: plan.groups,
        qualifiersPerGroup: plan.qualifiers,
      });
    }
    // Fixtures go out two evenings before the first match
    ctx.jobs.setClock(time.at(def.dates.start - 2, "20:00"));
    await fixtureService.generateFixtures(organizerUser, tournament.uuid, {
      legs: plan.legs ?? 1,
      thirdPlace: Boolean(plan.thirdPlace),
      replace: false,
    });

    // ---------- kick-off times: rounds spread over the dates, evening slots per ground ----------
    await tournament.reload({ include: [{ model: GameFormat, as: "gameFormat" }] });
    const matches = await Match.findAll({
      where: { tournamentId: tournament.id },
      order: [["matchNumber", "ASC"]],
    });
    const rounds = [...new Set(matches.map((m) => `${m.roundNumber}`))];
    const start = def.dates.start;
    const days = def.dates.end - start + 1;
    const dayOfRound = (index) =>
      plan.roundDays?.[index] ?? start + Math.floor((index * days) / rounds.length);
    const duration = durationOf(tournament);
    const slot = Math.ceil((duration + 15) / 15) * 15;
    const byDay = new Map();
    matches.forEach((match) => {
      const day = dayOfRound(rounds.indexOf(`${match.roundNumber}`));
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(match);
    });
    for (const [day, dayMatches] of byDay) {
      const slots = Math.ceil(dayMatches.length / grounds.length);
      const firstMinute = Math.max(7 * 60, 21 * 60 - (slots - 1) * slot - (slots > 3 ? 0 : 3 * 60));
      for (const [index, match] of dayMatches.entries()) {
        const minute = firstMinute + Math.floor(index / grounds.length) * slot;
        const clock = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
        await match.update({
          scheduledAt: time.at(day, clock),
          groundId: grounds[index % grounds.length].id,
        });
      }
    }

    // ---------- results ----------
    const gameFormat = await GameFormat.findByPk(tournament.gameFormatId);
    const settings = matchSettingsOf(tournament);
    const isOngoing = finalStatus === TOURNAMENT_STATUS.ONGOING;
    const todayStart = time.at(0, "00:00");
    let played = 0;
    let reopenMatch = null;
    for (;;) {
      const next = await Match.findOne({
        where: {
          tournamentId: tournament.id,
          status: MATCH_STATUS.SCHEDULED,
          homeTeamId: { [Op.ne]: null },
          awayTeamId: { [Op.ne]: null },
        },
        order: [
          ["scheduledAt", "ASC"],
          ["matchNumber", "ASC"],
        ],
      });
      if (!next) break;
      const end = next.scheduledAt.getTime() + (2 * settings.halfMinutes + 15) * time.MINUTE;
      if (end > time.runStartedAt.getTime()) break;
      if (isOngoing && next.scheduledAt >= todayStart) break;
      if (plan.maxPlayed !== undefined && played >= plan.maxPlayed) break;

      const outcome = plan.outcomes?.[played] ?? "normal";
      await player.play({
        match: next,
        tournament,
        actor: scorer,
        manager: organizerUser,
        outcome,
        gameFormat,
      });
      if (played === plan.reopen) reopenMatch = next;
      played += 1;
    }

    // An admin reopens a wrong result the next day; the scorer corrects it and declares again
    if (reopenMatch) {
      const admin = await models.User.findByPk(personas.admin.user.id);
      const since = new Date();
      const correctedAt = new Date(reopenMatch.scheduledAt.getTime() + 20 * time.HOUR);
      ctx.jobs.setClock(correctedAt);
      await live.reopenResult(admin, reopenMatch.uuid, { reason: REOPEN_REASON });
      await live.undoLastEvent(scorer, reopenMatch.uuid).catch(() => null);
      const fresh = await Match.findByPk(reopenMatch.id);
      const away = await models.Team.findByPk(fresh.awayTeamId);
      const squad = await player.squadOf(away.id);
      await live.addEvent(scorer, reopenMatch.uuid, {
        type: MATCH_EVENT_TYPE.GOAL,
        teamId: away.uuid,
        playerId: random.pick(squad).user.uuid,
        minute: 2 * settings.halfMinutes - 2,
      });
      await live.declareResult(scorer, reopenMatch.uuid, {});
      await ctx.sequelize.query(
        "UPDATE match_logs SET created_at = ? WHERE match_id = ? AND created_at >= ?",
        { replacements: [correctedAt, reopenMatch.id, since] },
      );
      await ctx.sequelize.query(
        "UPDATE match_events SET created_at = ?, updated_at = ? WHERE match_id = ? AND created_at >= ?",
        { replacements: [correctedAt, correctedAt, reopenMatch.id, since] },
      );
      await ctx.sequelize.query("UPDATE matches SET ended_at = ?, updated_at = ? WHERE id = ?", {
        replacements: [correctedAt, correctedAt, reopenMatch.id],
      });
    }

    // A tournament called off mid-way: the organizer cancels the matches that won't happen
    if (plan.cancelRest) {
      const rest = await Match.findAll({
        where: { tournamentId: tournament.id, status: MATCH_STATUS.SCHEDULED },
      });
      ctx.jobs.setClock(time.at(def.dates.start + 2, "09:00"));
      for (const match of rest) await live.cancelMatch(organizerUser, match.uuid);
      await ctx.sequelize.query(
        "UPDATE matches SET ended_at = ?, updated_at = ? WHERE tournament_id = ? AND status = ?",
        {
          replacements: [
            time.at(def.dates.start + 2, "09:00"),
            time.at(def.dates.start + 2, "09:00"),
            tournament.id,
            MATCH_STATUS.CANCELLED,
          ],
        },
      );
    }

    if (finalStatus !== TOURNAMENT_STATUS.ONGOING) await tournament.update({ status: finalStatus });

    const all = await Match.findAll({ where: { tournamentId: tournament.id } });
    ctx.matches[key] = all;
    totals.matches += all.length;
    totals.played += played;
    all.forEach((m) => {
      const status = Object.keys(MATCH_STATUS).find((k) => MATCH_STATUS[k] === m.status);
      totals.byStatus[status] = (totals.byStatus[status] ?? 0) + 1;
      if (m.decidedBy) totals.decidedBy[m.decidedBy] = (totals.decidedBy[m.decidedBy] ?? 0) + 1;
    });
    console.log(`  ${def.name}: ${all.length} matches, ${played} results`);
  }

  const [eventCounts] = await ctx.sequelize.query(
    "SELECT type, SUM(is_reverted) reverted, COUNT(*) n FROM match_events GROUP BY type ORDER BY type",
  );
  const [notices] = await ctx.sequelize.query("SELECT COUNT(*) n FROM card_notices");
  const label = (obj) =>
    Object.entries(obj)
      .map(([k, v]) => `${String(k).toLowerCase()} ${v}`)
      .join(", ");
  return {
    matches: `${totals.matches} (${label(totals.byStatus)})`,
    "decided by (1 regular, 2 extra time, 3 penalties, 4 tie)": label(totals.decidedBy),
    "events (type: count, undone)": eventCounts
      .map((r) => `${r.type}: ${r.n}/${r.reverted}`)
      .join(", "),
    "card notices": notices[0].n,
  };
};

module.exports = {
  name: "matches",
  description: "fixtures, schedules and finished results through the scoring service",
  run,
};
