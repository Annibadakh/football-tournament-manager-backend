// Awards through the app's award service: the automatic ones (champion, runner-up, third place,
// group winners, Golden Boot, most assists, most Player of the Match) calculated for every
// completed tournament as completing it would, then organizers' own awards picked from the data.
const awardService = require("../../../services/award.service");
const { AWARD_TYPE } = require("../../../constants/award.constants");
const { TOURNAMENT_STATUS } = require("../../../constants/tournament.constants");
const { TEAM_STATUS, MEMBER_STATUS } = require("../../../constants/team.constants");

/**
 * Organizer awards per tournament. `pick` chooses the winner from the results:
 *   fairPlay       confirmed team with the fewest cards (red = 3 yellows)
 *   championGk     the champion's goalkeeper
 *   youngest       the youngest player in any squad
 *   runnerUpDef    a defender from the runner-up
 *   topScorerOf    the top scorer of the team that finished third (or the runner-up)
 *   dayOffset      days after the tournament ended (ongoing: after its start)
 */
const CUSTOM = {
  completedRecent: [
    { title: "Best Goalkeeper", pick: "championGk" },
    { title: "Emerging Player of the Tournament", pick: "youngest" },
    { title: "Fair Play Award", pick: "fairPlay" },
  ],
  completedOld: [
    { title: "Best Goalkeeper", pick: "championGk" },
    { title: "Fair Play Award", pick: "fairPlay" },
  ],
  completedGroups: [
    { title: "Best Young Player", pick: "youngest" },
    { title: "Best Defender", pick: "runnerUpDef" },
  ],
  completedKolkata: [{ title: "Spirit of the Game", pick: "fairPlay" }],
  // Handed out mid-tournament: awards aren't only for finished events
  ongoingStreaming: [{ title: "Goal of the Group Stage", pick: "topScorerOf", dayOffset: 3 }],
};

const run = async (ctx) => {
  const { models, time, random } = ctx;
  const { Award, Tournament, User } = models;
  const q = async (sql, replacements) => (await ctx.sequelize.query(sql, { replacements }))[0];
  const totals = { automatic: 0, custom: 0, byType: {} };

  // ---------- automatic awards for every completed tournament ----------
  const completed = Object.values(ctx.tournaments).filter(
    ({ tournament }) => tournament.status === TOURNAMENT_STATUS.COMPLETED,
  );
  for (const { def, tournament, organizer } of completed) {
    // The organizer completes it on the last day (an admin did, if the organizer was blocked)
    const fresh = await Tournament.findByPk(tournament.id);
    ctx.jobs.setClock(time.at(def.dates.end, "22:30"));
    const completedBy = def.createdBy === "owner" ? ctx.users.personas.owner.user : organizer;
    totals.automatic += await awardService.recalculateAutomaticAwards(fresh, completedBy.id);
    const at = time.at(def.dates.end, "22:30");
    await q("UPDATE awards SET created_at = ?, updated_at = ? WHERE tournament_id = ?", [
      at,
      at,
      tournament.id,
    ]);
  }

  // ---------- organizers' own awards ----------
  const placeOf = async (tournamentId, type) =>
    (await Award.findOne({ where: { tournamentId, type, isAutomatic: true } }))?.teamId ?? null;
  const squadWith = (teamId, extraWhere = "", order = "tm.id") =>
    q(
      `SELECT tm.user_id id FROM team_members tm JOIN users u ON u.id = tm.user_id
       LEFT JOIN positions p ON p.id = tm.position_id
       WHERE tm.team_id = ? AND tm.status = ? AND u.password_hash IS NOT NULL ${extraWhere}
       ORDER BY ${order}`,
      [teamId, MEMBER_STATUS.ACTIVE],
    );
  const pickers = {
    fairPlay: async (tournament) => {
      const [row] = await q(
        `SELECT t.id, COALESCE(SUM(CASE e.type WHEN 3 THEN 1 WHEN 4 THEN 3 ELSE 0 END), 0) points
         FROM teams t LEFT JOIN match_events e ON e.team_id = t.id AND e.is_reverted = 0
         WHERE t.tournament_id = ? AND t.status = ? GROUP BY t.id ORDER BY points, t.id LIMIT 1`,
        [tournament.id, TEAM_STATUS.CONFIRMED],
      );
      return { teamId: row.id };
    },
    championGk: async (tournament) => {
      const teamId = await placeOf(tournament.id, AWARD_TYPE.CHAMPION);
      const [gk] = await squadWith(teamId, "AND p.code = 'GK'");
      return { userId: (gk ?? (await squadWith(teamId))[0]).id };
    },
    runnerUpDef: async (tournament) => {
      const teamId = await placeOf(tournament.id, AWARD_TYPE.RUNNER_UP);
      const [def] = await squadWith(teamId, "AND p.code = 'DEF'");
      return { userId: (def ?? (await squadWith(teamId))[0]).id };
    },
    youngest: async (tournament) => {
      const [row] = await q(
        `SELECT u.id FROM team_members tm JOIN teams t ON t.id = tm.team_id
         JOIN users u ON u.id = tm.user_id
         WHERE t.tournament_id = ? AND tm.status = ? AND u.date_of_birth IS NOT NULL
           AND u.password_hash IS NOT NULL
         ORDER BY u.date_of_birth DESC LIMIT 1`,
        [tournament.id, MEMBER_STATUS.ACTIVE],
      );
      return { userId: row.id };
    },
    topScorerOf: async (tournament) => {
      const [row] = await q(
        `SELECT e.player_user_id id, COUNT(*) goals FROM match_events e
         JOIN matches m ON m.id = e.match_id
         WHERE m.tournament_id = ? AND e.type = 1 AND e.is_reverted = 0
         GROUP BY e.player_user_id ORDER BY goals DESC, e.player_user_id LIMIT 1`,
        [tournament.id],
      );
      return { userId: row.id };
    },
  };

  for (const [key, awards] of Object.entries(CUSTOM)) {
    const { def, tournament, organizer } = ctx.tournaments[key];
    const organizerUser = await User.findByPk(organizer.id);
    for (const spec of awards) {
      const winner = await pickers[spec.pick](tournament);
      const input = { title: spec.title };
      if (winner.userId) input.playerId = (await User.findByPk(winner.userId)).uuid;
      else input.teamId = (await models.Team.findByPk(winner.teamId)).uuid;
      // Added the morning after the final (or during the event)
      const at = time.at(
        spec.dayOffset !== undefined ? def.dates.start + spec.dayOffset : def.dates.end + 1,
        `${String(random.int(9, 12)).padStart(2, "0")}:${random.pick(["00", "15", "30", "45"])}`,
      );
      ctx.jobs.setClock(at);
      const award = await awardService.createCustomAward(organizerUser, tournament.uuid, input);
      await q("UPDATE awards SET created_at = ?, updated_at = ? WHERE uuid = ?", [
        at,
        at,
        award.id,
      ]);
      totals.custom += 1;
    }
  }

  const byType = await q("SELECT type, COUNT(*) n FROM awards GROUP BY type ORDER BY type");
  const label = Object.fromEntries(Object.entries(AWARD_TYPE).map(([k, v]) => [v, k]));
  return {
    "automatic awards": totals.automatic,
    "organizer awards": totals.custom,
    "by type": byType.map((r) => `${label[r.type].toLowerCase()} ${r.n}`).join(", "),
  };
};

module.exports = {
  name: "awards",
  description: "automatic awards of completed tournaments, organizers' own awards",
  run,
};
