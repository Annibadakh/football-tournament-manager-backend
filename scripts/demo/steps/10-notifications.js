// In-app notifications, written by the app's own notification handlers:
//   1. every notification job the app queued while the earlier steps ran (fixtures published,
//      results, card notices, cancellations, a reschedule, a reopened result, awards), replayed
//      at the moment it happened in the story;
//   2. the team side that steps 3–4 built directly (join requests and decisions, captains added
//      by organizers, squad and staff invites and the answers, payments, kick-off reminders),
//      sent through notify() with the app's own wording and recipient rules.
// Older ones are mostly read, recent ones mostly unread. Nothing is emailed.
const notificationService = require("../../../services/notification.service");
const {
  NOTIFICATION_TYPE,
  NOTIFICATION_RULES,
} = require("../../../constants/notification.constants");
const { QUEUE, JOB } = require("../../../constants/job.constants");
const { TEAM_STATUS, TEAM_SOURCE, STAFF_ROLE } = require("../../../constants/team.constants");
const { INVITE_TYPE, INVITE_STATUS } = require("../../../constants/invite.constants");
const { PAYMENT_STATUS, PAYMENT_METHOD } = require("../../../constants/payment.constants");
const { MATCH_STATUS } = require("../../../constants/match.constants");

const STAFF_LABEL = {
  [STAFF_ROLE.SCORER]: "Scorer",
  [STAFF_ROLE.MEDIA_OPERATOR]: "Media operator",
};

const run = async (ctx) => {
  const { random, time } = ctx;
  const { links } = notificationService;
  const q = async (sql, replacements = []) => (await ctx.sequelize.query(sql, { replacements }))[0];
  const keepFrom = time.daysAgo(NOTIFICATION_RULES.KEEP_DAYS);
  const send = (at, payload) => {
    ctx.jobs.setClock(at);
    return notificationService.notify(payload);
  };

  // ---------- 2. team side, through notify() ----------
  const teams = await q(
    `SELECT t.*, tr.uuid t_uuid, tr.slug t_slug, tr.name t_name, tr.organizer_id,
            u.full_name captain_name
     FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id
     JOIN users u ON u.id = t.captain_user_id`,
  );
  const tournamentOf = (row) => ({ uuid: row.t_uuid, slug: row.t_slug, name: row.t_name });
  const decidedStatuses = [
    TEAM_STATUS.REJECTED,
    TEAM_STATUS.AWAITING_PAYMENT,
    TEAM_STATUS.CONFIRMED,
    TEAM_STATUS.WITHDRAWN,
    TEAM_STATUS.REMOVED,
  ];
  for (const team of teams) {
    const tournament = tournamentOf(team);
    if (team.source === TEAM_SOURCE.REQUEST) {
      await send(team.created_at, {
        type: NOTIFICATION_TYPE.TEAM_REQUEST_RECEIVED,
        userIds: [team.organizer_id],
        excludeUserId: team.captain_user_id,
        title: `New team request: ${team.name}`,
        body: `${team.captain_name} asked to register ${team.name} for ${tournament.name}.`,
        link: links.manageTournament(tournament),
        data: { teamId: team.uuid, tournamentId: tournament.uuid },
      });
      if (team.reviewed_at && decidedStatuses.includes(team.status)) {
        const isApproved = team.status !== TEAM_STATUS.REJECTED;
        await send(team.reviewed_at, {
          type: isApproved
            ? NOTIFICATION_TYPE.TEAM_REQUEST_APPROVED
            : NOTIFICATION_TYPE.TEAM_REQUEST_REJECTED,
          userIds: [team.captain_user_id],
          excludeUserId: team.reviewed_by,
          title: isApproved
            ? `${team.name} is in ${tournament.name}`
            : `${team.name} wasn't approved for ${tournament.name}`,
          body: isApproved ? "Your team request was approved." : (team.rejection_reason ?? null),
          link: isApproved ? links.team(team) : links.tournament(tournament),
          data: { teamId: team.uuid, tournamentId: tournament.uuid },
        });
      }
    } else {
      await send(team.created_at, {
        type: NOTIFICATION_TYPE.CAPTAIN_ASSIGNED,
        userIds: [team.captain_user_id],
        excludeUserId: team.created_by,
        title: `You're the captain of ${team.name}`,
        body: `${team.name} was added to ${tournament.name}. You can now build your squad.`,
        link: links.team(team),
        data: { teamId: team.uuid, tournamentId: tournament.uuid },
      });
    }
  }

  // Squad invites and the answers (the captain hears who joined or said no)
  const squadInvites = await q(
    `SELECT i.status, i.created_at, i.accepted_at, tm.user_id, tm.jersey_number, u.full_name,
            t.uuid team_uuid, t.name team_name, t.captain_user_id, c.full_name captain_name,
            tr.name t_name
     FROM invites i
     JOIN team_members tm ON tm.id = JSON_UNQUOTE(JSON_EXTRACT(i.payload, '$.teamMemberId'))
     JOIN users u ON u.id = tm.user_id
     JOIN teams t ON t.id = tm.team_id JOIN users c ON c.id = t.captain_user_id
     JOIN tournaments tr ON tr.id = t.tournament_id
     WHERE i.type = ? AND tm.user_id <> t.captain_user_id`,
    [INVITE_TYPE.TEAM_JOIN],
  );
  for (const invite of squadInvites) {
    const team = { uuid: invite.team_uuid, name: invite.team_name };
    await send(invite.created_at, {
      type: NOTIFICATION_TYPE.SQUAD_INVITE,
      userIds: [invite.user_id],
      title: `${invite.captain_name} invited you to ${team.name}`,
      body: `Join as #${invite.jersey_number} for ${invite.t_name}.`,
      link: links.dashboard(),
      data: { teamId: team.uuid },
    });
    const answered =
      invite.status === INVITE_STATUS.ACCEPTED || invite.status === INVITE_STATUS.DECLINED;
    if (!answered) continue;
    const isAccepted = invite.status === INVITE_STATUS.ACCEPTED;
    await send(
      invite.accepted_at ?? new Date(invite.created_at.getTime() + random.int(2, 30) * time.HOUR),
      {
        type: isAccepted
          ? NOTIFICATION_TYPE.SQUAD_INVITE_ACCEPTED
          : NOTIFICATION_TYPE.SQUAD_INVITE_DECLINED,
        userIds: [invite.captain_user_id],
        excludeUserId: invite.user_id,
        title: `${invite.full_name} ${isAccepted ? "joined" : "declined to join"} ${team.name}`,
        body: isAccepted ? `Playing as #${invite.jersey_number}.` : null,
        link: links.team(team),
        data: { teamId: team.uuid },
      },
    );
  }

  // Staff invites (scorers and media operators)
  const staffInvites = await q(
    `SELECT i.created_at, s.user_id, s.staff_role, i.invited_by, inv.full_name inviter,
            tr.uuid, tr.name
     FROM invites i
     JOIN tournament_staff s ON s.id = JSON_UNQUOTE(JSON_EXTRACT(i.payload, '$.staffId'))
     JOIN tournaments tr ON tr.id = s.tournament_id JOIN users inv ON inv.id = i.invited_by
     WHERE i.type = ?`,
    [INVITE_TYPE.STAFF_ASSIGN],
  );
  for (const invite of staffInvites) {
    await send(invite.created_at, {
      type: NOTIFICATION_TYPE.STAFF_INVITE,
      userIds: [invite.user_id],
      excludeUserId: invite.invited_by,
      title: `You're invited as ${STAFF_LABEL[invite.staff_role].toLowerCase()} for ${invite.name}`,
      body: `${invite.inviter} invited you. Accept or decline from your dashboard.`,
      link: links.dashboard(),
      data: { tournamentId: invite.uuid },
    });
  }

  // Payments that confirmed a team (an organizer recording cash doesn't notify themself)
  const payments = await q(
    `SELECT p.uuid, p.amount, p.paid_at, p.method, p.recorded_by_user_id, t.uuid team_uuid,
            t.name team_name, t.captain_user_id, tr.name t_name, tr.organizer_id
     FROM payments p JOIN teams t ON t.id = p.team_id JOIN tournaments tr ON tr.id = t.tournament_id
     WHERE p.status = ?`,
    [PAYMENT_STATUS.PAID],
  );
  for (const payment of payments) {
    await send(payment.paid_at, {
      type: NOTIFICATION_TYPE.PAYMENT_RECEIVED,
      userIds: [payment.captain_user_id, payment.organizer_id],
      excludeUserId:
        payment.method === PAYMENT_METHOD.OFFLINE ? payment.recorded_by_user_id : undefined,
      title: `Payment received: ${payment.team_name}`,
      body: `₹${payment.amount} for ${payment.t_name}. ${payment.team_name} is confirmed.`,
      link: links.team({ uuid: payment.team_uuid }),
      data: { teamId: payment.team_uuid, paymentId: payment.uuid },
    });
  }

  // Kick-off reminders (60 min before) for the last two days and the next hour
  const reminderMs = NOTIFICATION_RULES.REMINDER_MINUTES_BEFORE * time.MINUTE;
  const remindable = await q(
    `SELECT m.id, m.uuid, m.match_number, m.scheduled_at, m.home_team_id, m.away_team_id,
            m.tournament_id, h.name home, a.name away, tr.name t_name, g.name ground
     FROM matches m JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
     JOIN tournaments tr ON tr.id = m.tournament_id LEFT JOIN tournament_grounds g ON g.id = m.ground_id
     WHERE m.status NOT IN (?, ?) AND m.scheduled_at BETWEEN ? AND ?`,
    [
      MATCH_STATUS.CANCELLED,
      MATCH_STATUS.WALKOVER,
      time.daysAgo(2),
      new Date(time.runStartedAt.getTime() + reminderMs),
    ],
  );
  for (const match of remindable) {
    const userIds = [
      ...(await notificationService.squadsOf([match.home_team_id, match.away_team_id])),
      ...(await notificationService.scorersOf(match.tournament_id)),
    ];
    await send(new Date(match.scheduled_at.getTime() - reminderMs), {
      type: NOTIFICATION_TYPE.MATCH_REMINDER,
      userIds,
      title: `Kick-off in ${NOTIFICATION_RULES.REMINDER_MINUTES_BEFORE} minutes: ${match.home} vs ${match.away}`,
      body: [match.t_name, match.ground].filter(Boolean).join(" · ") || null,
      link: links.match(match),
      data: { matchId: match.uuid },
    });
  }

  // ---------- 1 + 2. run every notification job through the app's handlers ----------
  const lastId = async () => (await q("SELECT COALESCE(MAX(id), 0) id FROM notifications"))[0].id;
  let mark = await lastId();
  const stats = { jobs: 0, skippedOld: 0, unstamped: 0 };
  const replay = async (job) => {
    if (job.queue !== QUEUE.NOTIFY) return; // emails and live pushes: nothing to show later
    if (job.name === JOB.MATCH_REMINDER) return; // future reminders; past ones are above
    const at = job.at ?? time.runStartedAt;
    if (!job.at) stats.unstamped += 1;
    if (at < keepFrom) {
      stats.skippedOld += 1; // the app's clean-up would have removed it by now
      return;
    }
    ctx.jobs.setClock(at);
    const before = ctx.jobs.recorded.length;
    await ctx.jobs.handlers[`${job.queue}/${job.name}`](job.data);
    stats.jobs += 1;
    // Notifications written by this job happened at its time
    await q("UPDATE notifications SET created_at = ?, updated_at = ? WHERE id > ?", [at, at, mark]);
    mark = await lastId();
    // Jobs this one queued (a result fans out to notify jobs) run straight after it
    for (const nested of ctx.jobs.recorded.splice(before)) await replay({ ...nested, at });
  };
  const queued = ctx.jobs.recorded.splice(0).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  for (const job of queued) await replay(job);
  ctx.jobs.setClock(null);

  // ---------- read state: older ones mostly read, recent ones mostly unread ----------
  const rows = await q("SELECT id, created_at FROM notifications");
  const now = time.runStartedAt.getTime();
  const readUpdates = [];
  for (const row of rows) {
    const age = now - row.created_at.getTime();
    const chance = age > 2 * time.DAY ? 0.92 : age > 6 * time.HOUR ? 0.6 : 0.15;
    if (!random.chance(chance)) continue;
    const delay = random.int(5 * time.MINUTE, Math.max(6 * time.MINUTE, Math.min(age, time.DAY)));
    readUpdates.push([new Date(row.created_at.getTime() + delay), row.id]);
  }
  for (const [readAt, id] of readUpdates) {
    await q("UPDATE notifications SET read_at = ? WHERE id = ?", [readAt, id]);
  }

  const byType = await q(
    "SELECT type, COUNT(*) n, SUM(read_at IS NULL) unread FROM notifications GROUP BY type ORDER BY type",
  );
  const typeName = Object.fromEntries(Object.entries(NOTIFICATION_TYPE).map(([k, v]) => [v, k]));
  const personaRows = await q(
    `SELECT u.email, COUNT(*) n, SUM(n.read_at IS NULL) unread FROM notifications n
     JOIN users u ON u.id = n.user_id WHERE u.email IN (?) GROUP BY u.email ORDER BY n DESC`,
    [Object.values(ctx.users.personas).map((p) => p.user.email)],
  );
  return {
    "jobs run": stats.jobs,
    "older than 90 days (not kept)": stats.skippedOld,
    ...(stats.unstamped && { "without a story time (shown as now)": stats.unstamped }),
    notifications: rows.length,
    unread: rows.length - readUpdates.length,
    "by type (total/unread)": `\n    ${byType
      .map((r) => `${typeName[r.type].toLowerCase()} ${r.n}/${r.unread}`)
      .join("\n    ")}`,
    "personas (total/unread)": `\n    ${personaRows
      .map((r) => `${r.email} ${r.n}/${r.unread}`)
      .join("\n    ")}`,
  };
};

module.exports = {
  name: "notifications",
  description: "in-app notifications from every event so far, read and unread",
  run,
};
