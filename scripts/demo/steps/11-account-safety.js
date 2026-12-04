// Phase 10 states: terms consent, a locked account, account deletion requests in every status
// (the completed one through the app's own service, so a "Deleted player" shows in old squads and
// results), and an audit history that matches what the earlier steps did, backdated to when it
// happened in the story. Admin roles sign in with an emailed code: with SMTP off the API prints it
// in its console, so demo logins read it there (tick "remember this device" to do it once).
const accountDeletionService = require("../../../services/accountDeletion.service");
const {
  ACCOUNT_ROLE,
  ACCOUNT_ROLE_LABEL,
  ACCOUNT_STATUS,
  DELETION_REQUEST_STATUS,
  GENDER,
  TERMS_VERSION,
} = require("../../../constants/user.constants");
const { AUDIT_ACTION, AUDIT_ENTITY } = require("../../../constants/audit.constants");
const { LOGIN_LOCK } = require("../../../constants/auth.constants");
const { TOURNAMENT_STATUS } = require("../../../constants/tournament.constants");
const {
  TEAM_STATUS,
  TEAM_SOURCE,
  STAFF_ROLE,
  STAFF_STATUS,
  REVIEW_DECISION,
} = require("../../../constants/team.constants");
const { PAYMENT_METHOD } = require("../../../constants/payment.constants");

const STAFF_LABEL = {
  [STAFF_ROLE.SCORER]: "scorer",
  [STAFF_ROLE.MEDIA_OPERATOR]: "media operator",
};

// Demo IP addresses from the documentation ranges (never real people)
const IP_PREFIXES = ["203.0.113.", "198.51.100.", "192.0.2."];

const run = async (ctx) => {
  const { time, random } = ctx;
  const { User } = ctx.models;
  const q = async (sql, replacements = []) => (await ctx.sequelize.query(sql, { replacements }))[0];
  const { personas, password, domain } = ctx.users;
  const owner = personas.owner.user;
  const admin = personas.admin.user;
  const passwordHash = owner.passwordHash;
  // Never later than a few minutes before the seed ran (so "now" stays the newest moment)
  const latest = time.ago(5);
  const cap = (date) => new Date(Math.min(new Date(date).getTime(), latest.getTime()));
  const plusHours = (date, hours) => new Date(new Date(date).getTime() + hours * time.HOUR);

  // ---------- 1. consent: everyone who signed up accepted the terms then ----------
  await q(
    `UPDATE users SET terms_accepted_at = COALESCE(email_verified_at, created_at),
            terms_version = ? WHERE account_status <> ?`,
    [TERMS_VERSION, ACCOUNT_STATUS.GUEST],
  );

  // New personas for the Phase 10 screens
  const nextPhone = (() => {
    let n = 0;
    return () => `9${String(820000000 + (n += 1))}`;
  })();
  const makePersona = (email, fullName, extra = {}) =>
    User.create({
      fullName,
      email: `${email}@${domain}`,
      phone: nextPhone(),
      passwordHash,
      accountRole: ACCOUNT_ROLE.MEMBER,
      accountStatus: ACCOUNT_STATUS.VERIFIED,
      emailVerifiedAt: time.daysAgo(150),
      gender: GENDER.MALE,
      cityPlaceId: ctx.places.cities.pune.place.id,
      termsAcceptedAt: time.daysAgo(150),
      termsVersion: TERMS_VERSION,
      lastLoginAt: time.daysAgo(2),
      ...extra,
    });

  // Joined before consent was recorded: sees "accept the terms to continue" after signing in
  const oldTerms = await makePersona("terms.old", "Harsh Kulkarni", {
    termsAcceptedAt: null,
    termsVersion: null,
  });
  // Five wrong passwords just now: locked for 15 minutes from the seed run (or reset the password)
  const locked = await makePersona("locked", "Mahesh Pawar", {
    gender: GENDER.MALE,
    failedLoginCount: LOGIN_LOCK.MAX_FAILURES,
    failedLoginFirstAt: time.ago(6),
    lockedUntil: time.fromNow(LOGIN_LOCK.LOCK_MINUTES - 1),
  });
  const leaving = await makePersona("leaving", "Ritika Desai", { gender: GENDER.FEMALE });

  // Step 2 leaves created_at at the seed's run time: an account was created when it was verified
  // ("member since" on admin screens), before the deletion below clears the verification date
  await q("UPDATE users SET created_at = email_verified_at WHERE email_verified_at < created_at");

  // ---------- 2. deletion requests ----------
  const ACTIVE_STATUSES = [
    TOURNAMENT_STATUS.DRAFT,
    TOURNAMENT_STATUS.REGISTRATION_OPEN,
    TOURNAMENT_STATUS.ONGOING,
  ];
  const DeletionRequest = ctx.models.AccountDeletionRequest;
  const requestAt = {};
  const backdateRequest = (uuid, createdAt, decidedAt = null) =>
    q(
      "UPDATE account_deletion_requests SET created_at = ?, updated_at = ?, decided_at = ? WHERE uuid = ?",
      [createdAt, decidedAt ?? createdAt, decidedAt, uuid],
    );

  // Pending: waits for an admin
  const pending = await DeletionRequest.create({
    userId: leaving.id,
    reason: "Moving abroad for work, won't be playing here any more.",
    requesterName: leaving.fullName,
  });
  await backdateRequest(pending.uuid, time.ago(26 * 60));

  // Cancelled by the person themselves
  const cancelled = await DeletionRequest.create({
    userId: personas.allRounder.user.id,
    reason: null,
    requesterName: personas.allRounder.user.fullName,
    status: DELETION_REQUEST_STATUS.CANCELLED,
  });
  await backdateRequest(cancelled.uuid, time.daysAgo(21), time.daysAgo(20));

  // Rejected by an admin (through the app): the captain is still needed by his teams
  const captain = personas.captain.user;
  const rejected = await DeletionRequest.create({
    userId: captain.id,
    reason: "Too many notifications.",
    requesterName: captain.fullName,
  });
  ctx.jobs.setClock(time.daysAgo(9));
  await accountDeletionService.decideDeletionRequest(admin, rejected.uuid, {
    decision: accountDeletionService.DECISION.REJECT,
    note: "You captain teams in tournaments that are still running. Hand the captaincy to a teammate, or turn off match emails in your profile, then ask again.",
  });
  requestAt[rejected.uuid] = [time.daysAgo(10), time.daysAgo(9)];

  // Completed (through the app): a player whose tournaments are all over. His goals, cards and
  // awards stay; his name shows as "Deleted player" and his profile no longer opens.
  const [leaver] = await q(
    `SELECT u.id, u.uuid, u.full_name,
       (SELECT COUNT(*) FROM match_events e WHERE e.player_user_id = u.id AND e.type = 1
          AND e.is_reverted = 0) goals,
       (SELECT COUNT(*) FROM team_members tm JOIN tournaments tr ON tr.id = tm.tournament_id
          WHERE tm.user_id = u.id AND tr.status IN (?)) active_squads
     FROM users u
     WHERE u.account_role = ? AND u.account_status = ? AND u.id NOT IN (?)
       AND NOT EXISTS (
         SELECT 1 FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id
         WHERE t.captain_user_id = u.id AND tr.status IN (?))
       AND NOT EXISTS (SELECT 1 FROM tournament_staff s WHERE s.user_id = u.id)
     HAVING goals > 0 ORDER BY active_squads, goals DESC, u.id LIMIT 1`,
    [
      ACTIVE_STATUSES,
      ACCOUNT_ROLE.MEMBER,
      ACCOUNT_STATUS.VERIFIED,
      Object.values(personas).map((p) => p.user.id),
      ACTIVE_STATUSES,
    ],
  );
  const completed = await DeletionRequest.create({
    userId: leaver.id,
    reason: "I don't play any more. Please remove my details.",
    requesterName: leaver.full_name,
  });
  ctx.jobs.setClock(time.daysAgo(4));
  await accountDeletionService.decideDeletionRequest(admin, completed.uuid, {
    decision: accountDeletionService.DECISION.APPROVE,
    note: null,
  });
  await q("UPDATE users SET anonymized_at = ?, updated_at = ? WHERE id = ?", [
    time.daysAgo(4),
    time.daysAgo(4),
    leaver.id,
  ]);
  requestAt[completed.uuid] = [time.daysAgo(6), time.daysAgo(4)];
  for (const [uuid, [createdAt, decidedAt]] of Object.entries(requestAt))
    await backdateRequest(uuid, createdAt, decidedAt);
  ctx.jobs.setClock(null);

  // ---------- 3. audit history ----------
  const ipByActor = {};
  const ipFor = (actorId) =>
    (ipByActor[actorId] ??= `${random.pick(IP_PREFIXES)}${random.int(10, 250)}`);
  const entries = [];
  const add = (at, actorId, action, entityType, entityUuid, tournamentId, summary, details) =>
    entries.push({
      created_at: cap(at),
      actor_user_id: actorId,
      action,
      entity_type: entityType,
      entity_uuid: entityUuid,
      tournament_id: tournamentId,
      summary: summary.slice(0, 255),
      details: details ? JSON.stringify(details) : null,
      ip_address: actorId ? ipFor(actorId) : null,
    });

  // Accounts the admins created, and blocks
  const staffAccounts = await q(
    "SELECT id, uuid, full_name, account_role, account_status, created_by FROM users WHERE account_role IN (?, ?)",
    [ACCOUNT_ROLE.ADMIN, ACCOUNT_ROLE.ORGANIZER],
  );
  staffAccounts.forEach((u, i) =>
    add(
      time.daysAgo(220 - i * 3),
      u.created_by ?? owner.id,
      AUDIT_ACTION.USER_CREATED,
      AUDIT_ENTITY.USER,
      u.uuid,
      null,
      `Created ${ACCOUNT_ROLE_LABEL[u.account_role]} account for ${u.full_name}`,
      { accountRole: u.account_role },
    ),
  );
  const blockedUsers = await q(
    "SELECT uuid, full_name, account_role FROM users WHERE account_status = ?",
    [ACCOUNT_STATUS.BLOCKED],
  );
  blockedUsers.forEach((u) =>
    add(
      u.account_role === ACCOUNT_ROLE.ORGANIZER ? time.daysAgo(40) : time.daysAgo(15),
      u.account_role === ACCOUNT_ROLE.ORGANIZER ? owner.id : admin.id,
      AUDIT_ACTION.USER_BLOCKED,
      AUDIT_ENTITY.USER,
      u.uuid,
      null,
      `Blocked ${u.full_name}`,
    ),
  );

  // Tournaments: created, filled in, opened, started, finished or called off
  const tournaments = await q(
    `SELECT t.*, MIN(m.scheduled_at) first_kickoff, MAX(m.ended_at) last_whistle
     FROM tournaments t LEFT JOIN matches m ON m.tournament_id = t.id GROUP BY t.id`,
  );
  const byId = Object.fromEntries(tournaments.map((t) => [t.id, t]));
  const cancelDefs = Object.values(ctx.tournaments).filter(({ def }) => def.status === "CANCELLED");
  for (const t of tournaments) {
    const statusChange = (at, from, to) =>
      add(
        at,
        t.organizer_id,
        AUDIT_ACTION.TOURNAMENT_STATUS_CHANGED,
        AUDIT_ENTITY.TOURNAMENT,
        t.uuid,
        t.id,
        `Changed the status of ${t.name}`,
        { from, to },
      );
    add(
      t.created_at,
      t.created_by,
      AUDIT_ACTION.TOURNAMENT_CREATED,
      AUDIT_ENTITY.TOURNAMENT,
      t.uuid,
      t.id,
      `Created tournament ${t.name}`,
      { isStreamingEnabled: !!t.is_streaming_enabled },
    );
    if (t.organizer_id !== t.created_by || t.published_at) {
      const fields = [
        "description",
        "venueDetails",
        "contactPhone",
        "entryFee",
        "registrationDeadline",
      ];
      add(
        plusHours(t.created_at, 20),
        t.organizer_id,
        AUDIT_ACTION.TOURNAMENT_UPDATED,
        AUDIT_ENTITY.TOURNAMENT,
        t.uuid,
        t.id,
        `Edited ${t.name}: ${fields.join(", ")}`,
        { fields },
      );
    }
    if (t.published_at)
      statusChange(t.published_at, TOURNAMENT_STATUS.DRAFT, TOURNAMENT_STATUS.REGISTRATION_OPEN);
    const played = [TOURNAMENT_STATUS.ONGOING, TOURNAMENT_STATUS.COMPLETED].includes(t.status);
    const cancelDef = cancelDefs.find(({ tournament }) => tournament.id === t.id);
    if (played || (cancelDef && t.first_kickoff))
      statusChange(
        plusHours(t.first_kickoff, -2),
        TOURNAMENT_STATUS.REGISTRATION_OPEN,
        TOURNAMENT_STATUS.ONGOING,
      );
    if (t.status === TOURNAMENT_STATUS.COMPLETED)
      statusChange(
        plusHours(t.last_whistle, 1),
        TOURNAMENT_STATUS.ONGOING,
        TOURNAMENT_STATUS.COMPLETED,
      );
    if (cancelDef) {
      const wasOngoing = Boolean(t.first_kickoff);
      statusChange(
        wasOngoing ? time.at(cancelDef.def.dates.start + 2, "09:30") : time.daysAgo(3),
        wasOngoing ? TOURNAMENT_STATUS.ONGOING : TOURNAMENT_STATUS.REGISTRATION_OPEN,
        TOURNAMENT_STATUS.CANCELLED,
      );
    }
  }

  // Staff invites and removals
  // Staff rows carry the seed's run time; the invite that brought them in has the story's time
  const staff = await q(
    `SELECT s.*, u.full_name,
       (SELECT MIN(i.created_at) FROM invites i
        WHERE JSON_EXTRACT(i.payload, '$.staffId') = s.id) invited_at
     FROM tournament_staff s JOIN users u ON u.id = s.user_id`,
  );
  for (const s of staff) {
    const t = byId[s.tournament_id];
    add(
      s.invited_at ?? s.created_at,
      s.invited_by ?? t.organizer_id,
      AUDIT_ACTION.STAFF_INVITED,
      AUDIT_ENTITY.STAFF,
      s.uuid,
      t.id,
      `Invited ${s.full_name} as ${STAFF_LABEL[s.staff_role]} for ${t.name}`,
    );
    if (s.status === STAFF_STATUS.REMOVED)
      add(
        plusHours(s.joined_at ?? s.created_at, 48),
        t.organizer_id,
        AUDIT_ACTION.STAFF_REMOVED,
        AUDIT_ENTITY.STAFF,
        s.uuid,
        t.id,
        `Removed ${s.full_name} (${STAFF_LABEL[s.staff_role]}) from ${t.name}`,
      );
  }

  // Teams: added by organizers, requests reviewed, squads locked, teams removed
  const teams = await q(
    `SELECT t.*, u.full_name captain_name FROM teams t JOIN users u ON u.id = t.captain_user_id`,
  );
  for (const team of teams) {
    const t = byId[team.tournament_id];
    if (team.source === TEAM_SOURCE.ORGANIZER)
      add(
        team.created_at,
        team.created_by ?? t.organizer_id,
        AUDIT_ACTION.TEAM_ADDED,
        AUDIT_ENTITY.TEAM,
        team.uuid,
        t.id,
        `Added team ${team.name} (captain ${team.captain_name}) to ${t.name}`,
      );
    if (team.source === TEAM_SOURCE.REQUEST && team.reviewed_at) {
      const isRejected = team.status === TEAM_STATUS.REJECTED;
      add(
        team.reviewed_at,
        team.reviewed_by ?? t.organizer_id,
        AUDIT_ACTION.TEAM_REQUEST_REVIEWED,
        AUDIT_ENTITY.TEAM,
        team.uuid,
        t.id,
        `${isRejected ? "Rejected" : "Approved"} the request of ${team.name}`,
        isRejected
          ? { decision: REVIEW_DECISION.REJECT, reason: team.rejection_reason ?? null }
          : { decision: REVIEW_DECISION.APPROVE },
      );
    }
    if (team.is_squad_locked && team.locked_at)
      add(
        team.locked_at,
        team.locked_by ?? t.organizer_id,
        AUDIT_ACTION.TEAM_LOCK_CHANGED,
        AUDIT_ENTITY.TEAM,
        team.uuid,
        t.id,
        `Locked the squad of ${team.name}`,
      );
    if (team.status === TEAM_STATUS.REMOVED)
      add(
        plusHours(team.confirmed_at ?? team.reviewed_at ?? team.created_at, 72),
        t.organizer_id,
        AUDIT_ACTION.TEAM_REMOVED,
        AUDIT_ENTITY.TEAM,
        team.uuid,
        t.id,
        `Removed ${team.name} from ${t.name}`,
      );
  }

  // Offline payments the organizers recorded
  const offline = await q(
    `SELECT p.*, t.name team_name FROM payments p JOIN teams t ON t.id = p.team_id WHERE p.method = ?`,
    [PAYMENT_METHOD.OFFLINE],
  );
  for (const p of offline) {
    const t = byId[p.tournament_id];
    add(
      p.paid_at ?? p.created_at,
      p.recorded_by_user_id ?? t.organizer_id,
      AUDIT_ACTION.OFFLINE_PAYMENT_RECORDED,
      AUDIT_ENTITY.PAYMENT,
      p.uuid,
      t.id,
      `Recorded an offline payment of ₹${Number(p.amount).toFixed(2)} for ${p.team_name}`,
      { mode: p.offline_mode, reference: p.reference ?? null },
    );
  }

  // The app already wrote entries while the earlier steps ran (fixtures, walkovers, cancellations,
  // the reopened result, the deletion decisions) at the moment the seed ran: move them back to
  // when they happened in the story
  await q(
    `UPDATE audit_logs a JOIN (SELECT tournament_id, MIN(scheduled_at) first_kickoff
       FROM matches GROUP BY tournament_id) m ON m.tournament_id = a.tournament_id
     SET a.created_at = LEAST(m.first_kickoff - INTERVAL 3 DAY, ?) WHERE a.action = ?`,
    [latest, AUDIT_ACTION.FIXTURES_GENERATED],
  );
  const matchLogAction = {
    [AUDIT_ACTION.MATCH_AWARDED]: "walkover",
    [AUDIT_ACTION.MATCH_CANCELLED]: "cancelled",
    [AUDIT_ACTION.RESULT_REOPENED]: "result_reopened",
  };
  // Step 6 moved the called-off matches back but not their log lines: line them up first
  await q(
    `UPDATE match_logs l JOIN matches m ON m.id = l.match_id
     SET l.created_at = m.ended_at WHERE l.action = 'cancelled' AND l.created_at > m.ended_at`,
  );
  for (const [action, logAction] of Object.entries(matchLogAction)) {
    await q(
      `UPDATE audit_logs a JOIN matches m ON m.uuid = a.entity_uuid
       SET a.created_at = LEAST(COALESCE(
         (SELECT MAX(l.created_at) FROM match_logs l WHERE l.match_id = m.id AND l.action = ?),
         m.ended_at, m.scheduled_at), ?)
       WHERE a.action = ?`,
      [logAction, latest, Number(action)],
    );
  }

  await q("UPDATE audit_logs SET created_at = ? WHERE action = ?", [
    time.daysAgo(9),
    AUDIT_ACTION.DELETION_REJECTED,
  ]);
  await q("UPDATE audit_logs SET created_at = ? WHERE action = ?", [
    time.daysAgo(4),
    AUDIT_ACTION.ACCOUNT_DELETED,
  ]);
  await q("UPDATE audit_logs SET ip_address = ? WHERE ip_address IS NULL AND actor_user_id = ?", [
    ipFor(admin.id),
    admin.id,
  ]);
  const appEntries = await q(
    "SELECT DISTINCT actor_user_id FROM audit_logs WHERE ip_address IS NULL",
  );
  for (const { actor_user_id: actorId } of appEntries)
    if (actorId)
      await q(
        "UPDATE audit_logs SET ip_address = ? WHERE ip_address IS NULL AND actor_user_id = ?",
        [ipFor(actorId), actorId],
      );

  entries.sort((a, b) => a.created_at - b.created_at);
  for (let i = 0; i < entries.length; i += 500) {
    const chunk = entries.slice(i, i + 500);
    await q(
      `INSERT INTO audit_logs (created_at, actor_user_id, action, entity_type, entity_uuid,
         tournament_id, summary, details, ip_address) VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
      chunk.flatMap((e) => [
        e.created_at,
        e.actor_user_id,
        e.action,
        e.entity_type,
        e.entity_uuid,
        e.tournament_id,
        e.summary,
        e.details,
        e.ip_address,
      ]),
    );
  }

  const byAction = await q(
    "SELECT action, COUNT(*) n FROM audit_logs GROUP BY action ORDER BY action",
  );
  const actionName = Object.fromEntries(Object.entries(AUDIT_ACTION).map(([k, v]) => [v, k]));
  const noTerms = await q(
    "SELECT COUNT(*) n FROM users WHERE terms_version IS NULL AND account_status NOT IN (?, ?)",
    [ACCOUNT_STATUS.GUEST, ACCOUNT_STATUS.DELETED],
  );
  return {
    "terms accepted": `everyone who signed up (not yet: guests, and ${oldTerms.email} → sees the accept screen; ${noTerms[0].n} in total)`,
    "locked account": `${locked.email} (until ~15 min after this run, or reset the password)`,
    "deletion requests": `pending ${leaving.email}, cancelled ${personas.allRounder.user.email}, rejected ${captain.email}, completed (${leaver.full_name} → Deleted player)`,
    "audit log": byAction.map((r) => `${actionName[r.action].toLowerCase()} ${r.n}`).join(", "),
    "admin sign-in": `superadmin, admins and organizers get an emailed code: with SMTP off it's printed in the API console (password ${password})`,
  };
};

module.exports = {
  name: "account-safety",
  description: "terms consent, a locked account, deletion requests, backdated audit history",
  run,
};
