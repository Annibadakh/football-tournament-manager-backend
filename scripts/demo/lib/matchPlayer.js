// Plays a match through the app's own live-scoring service (the same calls the scorer's screen
// makes), then moves its timestamps back to when the match was "really" played.
const liveService = require("../../../services/live.service");
const {
  MATCH_PERIOD,
  MATCH_EVENT_TYPE,
  MATCH_STAGE,
  DECIDED_BY,
} = require("../../../constants/match.constants");
const { matchSettingsOf } = require("../../../services/fixtureCommon.service");

const BREAK_MINUTES = 10;

// Average goals per match by players per side (small-sided games score more)
const goalsPerMatch = (playersPerSide) =>
  ({ 5: 6, 6: 5, 7: 4.4, 8: 4, 9: 3.6, 11: 2.8 })[playersPerSide] ?? 3.5;

const createMatchPlayer = (ctx) => {
  const { models, random, time } = ctx;
  const { Match, MatchEvent, MatchLog, TeamMember, User } = models;
  const starIds = new Set(["player", "playerWomen"].map((key) => ctx.users.personas[key].user.id));
  const strengthByTeam = new Map();
  const strengthOf = (teamId) => {
    if (!strengthByTeam.has(teamId)) strengthByTeam.set(teamId, 0.6 + random.next() * 0.9);
    return strengthByTeam.get(teamId);
  };

  const poisson = (mean) => {
    const limit = Math.exp(-mean);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= random.next();
    } while (p > limit);
    return k - 1;
  };

  const squadOf = async (teamId) =>
    TeamMember.findAll({
      where: { teamId, status: 2 },
      include: [
        { model: User, as: "user", attributes: ["id", "uuid", "fullName"] },
        { model: models.Position, as: "position", attributes: ["code"] },
      ],
    });

  // Goals favour forwards, midfielders and the star personas
  const scorerWeight = (member) =>
    (starIds.has(member.userId) ? 6 : 1) *
    ({ FWD: 3, MID: 2, DEF: 0.7, GK: 0.05 }[member.position.code] ?? 1);
  // The app's defaults (half length, extra time) depend on players per side
  const settingsOf = (tournament, gameFormat) =>
    matchSettingsOf({ ...tournament.get({ plain: true }), gameFormat });

  const pickWeighted = (members, weight) =>
    random.weighted(members.map((member) => [member, weight(member)]));

  /**
   * Squads, the normal-time score and every planned event of a match (with its minute), plus
   * helpers that send events and clock changes through the live-scoring service.
   * forceLevel: both teams score the same in normal time (extra time, penalties, a tie).
   */
  const setupMatch = async ({
    match,
    tournament,
    actor,
    gameFormat,
    homeTeam,
    awayTeam,
    forceLevel,
  }) => {
    const settings = settingsOf(tournament, gameFormat);
    const half = settings.halfMinutes;
    const extraHalf = settings.extraTimeHalfMinutes;
    const isKnockout = match.stage === MATCH_STAGE.KNOCKOUT;
    const squads = { home: await squadOf(homeTeam.id), away: await squadOf(awayTeam.id) };
    const teams = { home: homeTeam, away: awayTeam };

    // Score for normal time; forced draws for extra time / penalties / tie
    const mean = goalsPerMatch(gameFormat.playersPerSide) / 2;
    const goals = {
      home: poisson(mean * strengthOf(homeTeam.id)),
      away: poisson(mean * strengthOf(awayTeam.id)),
    };
    if (forceLevel) goals.away = goals.home;

    // Each player is booked at most once here; a deliberate second yellow is added separately
    const booked = new Set();
    const event = (side, type, minute, extra = {}) => {
      const pool = squads[side];
      const unbooked = pool.filter((m) => !booked.has(m.userId));
      const player =
        type === MATCH_EVENT_TYPE.GOAL
          ? pickWeighted(pool, scorerWeight)
          : random.pick(unbooked.length ? unbooked : pool);
      if (type !== MATCH_EVENT_TYPE.GOAL && type !== MATCH_EVENT_TYPE.OWN_GOAL)
        booked.add(player.userId);
      const assist =
        type === MATCH_EVENT_TYPE.GOAL && pool.length > 1 && random.chance(0.6)
          ? random.pick(pool.filter((m) => m.userId !== player.userId))
          : null;
      return { side, type, minute, player, assist, ...extra };
    };

    // Plan every event of normal time with a minute
    const planned = [];
    for (const side of ["home", "away"]) {
      for (let i = 0; i < goals[side]; i += 1) {
        // About 1 goal in 30 is an own goal by the other team (still counts for `side`)
        if (random.chance(0.035)) {
          planned.push(
            event(
              side === "home" ? "away" : "home",
              MATCH_EVENT_TYPE.OWN_GOAL,
              random.int(1, 2 * half),
            ),
          );
        } else {
          planned.push(event(side, MATCH_EVENT_TYPE.GOAL, random.int(1, 2 * half)));
        }
      }
      const yellows = poisson(0.7);
      for (let i = 0; i < yellows; i += 1) {
        planned.push(event(side, MATCH_EVENT_TYPE.YELLOW_CARD, random.int(5, 2 * half)));
      }
      if (random.chance(0.03)) {
        planned.push(event(side, MATCH_EVENT_TYPE.RED_CARD, random.int(20, 2 * half)));
      }
    }
    // A second yellow now and then (the app adds the red card itself)
    const firstYellow = planned.find((e) => e.type === MATCH_EVENT_TYPE.YELLOW_CARD);
    if (firstYellow && random.chance(0.08) && firstYellow.minute < 2 * half - 3) {
      planned.push({ ...firstYellow, minute: random.int(firstYellow.minute + 1, 2 * half) });
    }
    planned.sort((a, b) => a.minute - b.minute);

    const sentOff = new Set();
    const send = async (input) => {
      let e = input;
      if (sentOff.has(e.player.userId)) {
        // A sent-off player can't score: the goal goes to a teammate still on the pitch, so
        // planned scores (and forced draws) hold. Their bookings are simply dropped.
        const isGoal = [MATCH_EVENT_TYPE.GOAL, MATCH_EVENT_TYPE.OWN_GOAL].includes(e.type);
        const onPitch = squads[e.side].filter((m) => !sentOff.has(m.userId));
        if (!isGoal || !onPitch.length) return;
        e = { ...e, player: random.pick(onPitch), assist: null };
      }
      try {
        await liveService.addEvent(actor, match.uuid, {
          type: e.type,
          teamId: teams[e.side].uuid,
          playerId: e.player.user.uuid,
          assistId: e.assist?.user.uuid,
          minute: e.minute,
        });
      } catch (err) {
        // e.g. a booking for a player who was sent off moments earlier: skip it
        if (err.statusCode && err.statusCode < 500) return;
        throw err;
      }
      if (e.type === MATCH_EVENT_TYPE.RED_CARD) sentOff.add(e.player.userId);
    };
    const period = (p) => liveService.changePeriod(actor, match.uuid, { period: p });

    return { half, extraHalf, isKnockout, squads, teams, goals, event, send, planned, period };
  };

  /**
   * outcome: "normal" | "extraTime" | "penalties" | "tie" | "walkover" | "forfeit" | "cancelled"
   * Returns the match after the result is in.
   */
  const play = async ({ match, tournament, actor, manager, outcome = "normal", gameFormat }) => {
    const playStarted = new Date();
    const kickoff = match.scheduledAt;
    const homeTeam = await models.Team.findByPk(match.homeTeamId);
    const awayTeam = await models.Team.findByPk(match.awayTeamId);
    // Notifications from this match (result, card notices) belong to its final whistle
    const fullLength = 2 * settingsOf(tournament, gameFormat).halfMinutes + BREAK_MINUTES + 5;
    ctx.jobs.setClock(
      ["walkover", "forfeit", "cancelled"].includes(outcome)
        ? kickoff
        : new Date(kickoff.getTime() + fullLength * time.MINUTE),
    );

    if (["walkover", "forfeit"].includes(outcome)) {
      const winner = random.chance(0.5) ? homeTeam : awayTeam;
      await liveService.awardMatch(manager, match.uuid, {
        type: outcome,
        winnerTeamId: winner.uuid,
      });
      await backdate(match, kickoff, playStarted, 0);
      return;
    }
    if (outcome === "cancelled") {
      await liveService.cancelMatch(manager, match.uuid);
      await backdate(match, kickoff, playStarted, 0);
      return;
    }

    const setup = await setupMatch({
      match,
      tournament,
      actor,
      gameFormat,
      homeTeam,
      awayTeam,
      forceLevel: ["extraTime", "penalties", "tie"].includes(outcome),
    });
    const { half, extraHalf, isKnockout, squads, goals, event, send, planned, period } = setup;
    if (isKnockout && outcome === "normal" && goals.home === goals.away) {
      outcome = random.chance(0.5) ? "extraTime" : "penalties";
    }

    await period(MATCH_PERIOD.FIRST_HALF);
    for (const e of planned.filter((x) => x.minute <= half)) await send(e);
    await period(MATCH_PERIOD.HALF_TIME);
    await period(MATCH_PERIOD.SECOND_HALF);
    for (const e of planned.filter((x) => x.minute > half)) await send(e);

    // A scoring mistake fixed on the spot: a goal entered by mistake, then undone
    if (random.chance(0.06) && squads.home.length) {
      await send(event("home", MATCH_EVENT_TYPE.GOAL, 2 * half));
      await liveService.undoLastEvent(actor, match.uuid);
    }
    await period(MATCH_PERIOD.FULL_TIME);

    let decidedBy;
    let winnerTeamId;
    let extraMinutes = 0;
    if (outcome === "extraTime" || outcome === "penalties") {
      await period(MATCH_PERIOD.EXTRA_FIRST_HALF);
      await period(MATCH_PERIOD.EXTRA_HALF_TIME);
      await period(MATCH_PERIOD.EXTRA_SECOND_HALF);
      if (outcome === "extraTime") {
        const side = random.chance(0.5) ? "home" : "away";
        await send(event(side, MATCH_EVENT_TYPE.GOAL, 2 * half + random.int(1, 2 * extraHalf)));
      }
      await period(MATCH_PERIOD.FINISHED);
      extraMinutes = 2 * extraHalf + 5;
      if (outcome === "penalties") {
        decidedBy = DECIDED_BY.PENALTIES;
        winnerTeamId = (random.chance(0.5) ? homeTeam : awayTeam).uuid;
      }
    }
    if (outcome === "tie") decidedBy = DECIDED_BY.TIE;

    // Player of the Match for most games: usually from the winning side
    const fresh = await Match.findByPk(match.id);
    let potm = null;
    if (random.chance(0.8)) {
      const leading =
        fresh.homeScore === fresh.awayScore
          ? random.pick(["home", "away"])
          : fresh.homeScore > fresh.awayScore
            ? "home"
            : "away";
      potm = pickWeighted(squads[leading], scorerWeight);
    }
    await liveService.declareResult(actor, match.uuid, {
      decidedBy,
      winnerTeamId,
      potmPlayerId: potm?.user.uuid,
    });
    await backdate(match, kickoff, playStarted, extraMinutes);
  };

  /**
   * Leaves a match live right now, at a period and minute: events up to that minute go in
   * through the live-scoring service, and every timestamp (kick-off, period start, events, logs)
   * is set so the app's own clock shows `minute` at the moment the seed finishes.
   * Breaks (half-time, full time, extra-time break) take `minute` as minutes into the break.
   */
  const playLive = async ({
    match,
    tournament,
    actor,
    gameFormat,
    period: target,
    minute,
    beforeKickoff,
  }) => {
    const homeTeam = await models.Team.findByPk(match.homeTeamId);
    const awayTeam = await models.Team.findByPk(match.awayTeamId);
    const goesToExtraTime = target >= MATCH_PERIOD.EXTRA_FIRST_HALF;
    const setup = await setupMatch({
      match,
      tournament,
      actor,
      gameFormat,
      homeTeam,
      awayTeam,
      forceLevel: goesToExtraTime,
    });
    const { half, extraHalf, event, send, planned, period } = setup;
    const P = MATCH_PERIOD;
    const ET_BREAK = 2;

    // Wall-clock minutes from kick-off at which each period starts
    const startsAt = {
      [P.FIRST_HALF]: 0,
      [P.HALF_TIME]: half,
      [P.SECOND_HALF]: half + BREAK_MINUTES,
      [P.FULL_TIME]: 2 * half + BREAK_MINUTES,
      [P.EXTRA_FIRST_HALF]: 2 * half + BREAK_MINUTES + 5,
      [P.EXTRA_HALF_TIME]: 2 * half + extraHalf + BREAK_MINUTES + 5,
      [P.EXTRA_SECOND_HALF]: 2 * half + extraHalf + BREAK_MINUTES + 5 + ET_BREAK,
    };
    const baseMinute = {
      [P.FIRST_HALF]: 0,
      [P.SECOND_HALF]: half,
      [P.EXTRA_FIRST_HALF]: 2 * half,
      [P.EXTRA_SECOND_HALF]: 2 * half + extraHalf,
    };
    const playing = target in baseMinute;
    // The football minute the match has reached (the clock shows this)
    const reached = playing
      ? minute
      : { [P.HALF_TIME]: half, [P.FULL_TIME]: 2 * half, [P.EXTRA_HALF_TIME]: 2 * half + extraHalf }[
          target
        ];
    // Half a minute into the current minute (the app counts the 1st minute from kick-off)
    const nowWall = playing
      ? startsAt[target] + (minute - baseMinute[target] - 1) + 0.5
      : startsAt[target] + minute;
    const kickoff = new Date(time.runStartedAt.getTime() - nowWall * time.MINUTE);
    // e.g. put the planned kick-off time on the fixture before the match starts
    if (beforeKickoff) await beforeKickoff(kickoff);
    const wallOf = (m) => {
      if (m <= half) return m - 0.5;
      if (m <= 2 * half) return m - 0.5 + BREAK_MINUTES;
      if (m <= 2 * half + extraHalf) return m - 0.5 + BREAK_MINUTES + 5;
      return m - 0.5 + BREAK_MINUTES + 5 + ET_BREAK;
    };

    // Timestamps: whatever an action wrote (logs, events) gets the wall-clock time it happened
    const lastId = async (table) =>
      (await ctx.sequelize.query(`SELECT COALESCE(MAX(id), 0) id FROM ${table}`))[0][0].id;
    let marks = { logs: await lastId("match_logs"), events: await lastId("match_events") };
    const stamp = async (wallMinutes) => {
      const at = new Date(kickoff.getTime() + wallMinutes * time.MINUTE);
      await ctx.sequelize.query(
        "UPDATE match_logs SET created_at = ? WHERE match_id = ? AND id > ?",
        {
          replacements: [at, match.id, marks.logs],
        },
      );
      await ctx.sequelize.query(
        "UPDATE match_events SET created_at = ?, updated_at = ? WHERE match_id = ? AND id > ?",
        { replacements: [at, at, match.id, marks.events] },
      );
      marks = { logs: await lastId("match_logs"), events: await lastId("match_events") };
    };

    // Extra time: now and then a goal, and a booking or two
    if (goesToExtraTime) {
      if (random.chance(0.5)) {
        const side = random.chance(0.5) ? "home" : "away";
        planned.push(event(side, MATCH_EVENT_TYPE.GOAL, 2 * half + random.int(1, 2 * extraHalf)));
      }
      for (const side of ["home", "away"]) {
        if (random.chance(0.4)) {
          planned.push(
            event(side, MATCH_EVENT_TYPE.YELLOW_CARD, 2 * half + random.int(1, 2 * extraHalf)),
          );
        }
      }
      planned.sort((a, b) => a.minute - b.minute);
    }

    const order = [
      P.FIRST_HALF,
      P.HALF_TIME,
      P.SECOND_HALF,
      P.FULL_TIME,
      P.EXTRA_FIRST_HALF,
      P.EXTRA_HALF_TIME,
      P.EXTRA_SECOND_HALF,
    ];
    for (const p of order.slice(0, order.indexOf(target) + 1)) {
      await period(p);
      await stamp(startsAt[p]);
      if (!(p in baseMinute)) continue;
      const end =
        p === target ? reached : baseMinute[p] + (p >= P.EXTRA_FIRST_HALF ? extraHalf : half);
      const from = baseMinute[p];
      for (const e of planned.filter((x) => x.minute > from && x.minute <= end)) {
        // Nothing "in the future": an event in the current minute only if it has started
        if (p === target && e.minute >= reached) continue;
        await send(e);
        await stamp(wallOf(e.minute));
      }
    }

    const periodStartedAt = new Date(kickoff.getTime() + startsAt[target] * time.MINUTE);
    await ctx.sequelize.query(
      "UPDATE matches SET started_at = ?, period_started_at = ?, updated_at = ? WHERE id = ?",
      { replacements: [kickoff, periodStartedAt, time.runStartedAt, match.id] },
    );
    return { kickoff };
  };

  // Real minute → wall-clock offset from kick-off (half-time and extra-time breaks)
  const offsetMinutes = (minute, eventPeriod, half) => {
    if (eventPeriod >= MATCH_PERIOD.EXTRA_FIRST_HALF) return minute + BREAK_MINUTES + 5;
    if (eventPeriod >= MATCH_PERIOD.SECOND_HALF || minute > half) return minute + BREAK_MINUTES;
    return minute;
  };

  const backdate = async (match, kickoff, since, extraMinutes) => {
    const tournament = await models.Tournament.findByPk(match.tournamentId);
    const gameFormat = await models.GameFormat.findByPk(tournament.gameFormatId);
    const half = settingsOf(tournament, gameFormat).halfMinutes;
    const end = new Date(
      kickoff.getTime() + (2 * half + BREAK_MINUTES + extraMinutes) * time.MINUTE,
    );
    const at = (minutes) => new Date(kickoff.getTime() + minutes * time.MINUTE);
    const { Op } = require("sequelize");

    const events = await MatchEvent.findAll({
      where: { matchId: match.id, createdAt: { [Op.gte]: since } },
    });
    for (const e of events) {
      await ctx.sequelize.query(
        "UPDATE match_events SET created_at = ?, updated_at = ? WHERE id = ?",
        {
          replacements: [
            at(offsetMinutes(e.minute ?? 0, e.period, half)),
            at(offsetMinutes(e.minute ?? 0, e.period, half)),
            e.id,
          ],
        },
      );
    }
    const logs = await MatchLog.findAll({
      where: { matchId: match.id, createdAt: { [Op.gte]: since } },
      order: [["id", "ASC"]],
    });
    const span = (end - kickoff) / time.MINUTE;
    for (const [index, log] of logs.entries()) {
      const minutes = logs.length > 1 ? (index / (logs.length - 1)) * span : 0;
      await ctx.sequelize.query("UPDATE match_logs SET created_at = ? WHERE id = ?", {
        replacements: [at(minutes), log.id],
      });
    }
    await ctx.sequelize.query(
      "UPDATE card_notices SET created_at = ?, updated_at = ? WHERE source_match_id = ? AND created_at >= ?",
      { replacements: [end, end, match.id, since] },
    );
    const fresh = await Match.findByPk(match.id);
    await ctx.sequelize.query(
      "UPDATE matches SET started_at = ?, ended_at = ?, period_started_at = ?, updated_at = ? WHERE id = ?",
      {
        replacements: [
          fresh.startedAt ? kickoff : null,
          fresh.endedAt ? end : null,
          fresh.periodStartedAt ? end : null,
          end,
          match.id,
        ],
      },
    );
    return end;
  };

  return { play, playLive, backdate, squadOf, settingsOf };
};

module.exports = { createMatchPlayer };
