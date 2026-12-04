// Home-page content through the app's CMS service (the admin screens' own calls): posters,
// announcements and sponsored cards in every state and targeting, plus 30 days of impression and
// click stats for the sponsored cards (the only kind the app counts). The service writes its own
// audit entries (created, edited); they're moved back to when that happened.
// Image files can't be uploaded without S3, so poster images are references in the admin's
// upload folder (as an upload would create) and the service's "is it uploaded?" check is answered
// here. With storage configured, upload files under those keys to see them.
const cmsService = require("../../../services/cms.service");
const storageService = require("../../../services/storage.service");
const { CMS_KIND, CMS_TARGET_SCOPE, CMS_RULES } = require("../../../constants/cms.constants");
const { UPLOAD_RULES, UPLOAD_PURPOSE } = require("../../../constants/upload.constants");
const { AUDIT_ACTION } = require("../../../constants/audit.constants");
const { CMS_ITEMS } = require("../data/cms");

const run = async (ctx) => {
  const { models, random, time } = ctx;
  const { User, Match, CmsItem } = models;
  const { personas } = ctx.users;
  const q = async (sql, replacements = []) => (await ctx.sequelize.query(sql, { replacements }))[0];

  const admin = await User.findByPk(personas.admin.user.id);
  const owner = await User.findByPk(personas.owner.user.id);
  const imagePrefix = (actor) => UPLOAD_RULES[UPLOAD_PURPOSE.CMS_IMAGE].keyPrefix(actor.uuid);
  storageService.getObjectMetadata = async (key) =>
    key.includes("/demo-") ? { contentType: "image/jpeg", contentLength: 180000 } : null;

  const linkFor = async (link) => {
    if (!link) return undefined;
    if (typeof link === "string") return link;
    if (link.tournament) return `/tournaments/${ctx.tournaments[link.tournament].tournament.slug}`;
    if (link.team) return `/teams/${ctx.teams[link.team[0]][link.team[1]].team.uuid}`;
    if (link.player) return `/players/${personas[link.player].user.uuid}`;
    const [key, number] = link.match;
    const match = await Match.findOne({
      where: { tournamentId: ctx.tournaments[key].tournament.id, matchNumber: number },
    });
    return `/matches/${match.uuid}`;
  };

  const counts = { live: 0, scheduled: 0, expired: 0, paused: 0 };
  let statRows = 0;
  const today = time.day(0);
  for (const [index, spec] of CMS_ITEMS.entries()) {
    // Most items by the admin; a few by the superadmin
    const actor = index % 5 === 4 ? owner : admin;
    const startsAt = time.at(spec.starts, "06:00");
    const endsAt =
      spec.ends === null || spec.ends === undefined ? null : time.at(spec.ends, "23:59");
    const item = await cmsService.createItem(actor, {
      kind: CMS_KIND[spec.kind],
      title: spec.title,
      body: spec.body,
      ctaLabel: spec.ctaLabel,
      advertiser: spec.advertiser,
      imageKey: spec.poster ? `${imagePrefix(actor)}demo-${spec.poster}` : undefined,
      link: await linkFor(spec.link),
      targets: await Promise.all(
        (spec.targets ?? []).map(async ([scope, cityKey]) => ({
          scope: CMS_TARGET_SCOPE[scope],
          placeId: (
            await models.Place.findOne({ where: { googlePlaceId: `demo_city_${cityKey}` } })
          ).uuid,
        })),
      ),
      startsAt,
      endsAt,
      sortOrder: spec.sortOrder,
      isActive: true,
    });
    // Paused by the admin later on (an ad: a few days ago, so its stats stop there)
    const pausedAt = spec.paused ? time.daysAgo(spec.pausedDays ?? 1) : null;
    if (spec.paused) await cmsService.updateItem(actor, item.id, { isActive: false });

    // Prepared a few days before it started (or a week ago, if it starts later)
    const createdAt = new Date(
      Math.min(startsAt.getTime(), time.runStartedAt.getTime()) - 3 * time.DAY,
    );
    await q("UPDATE cms_items SET created_at = ?, updated_at = ? WHERE uuid = ?", [
      createdAt,
      pausedAt ?? createdAt,
      item.id,
    ]);
    // The audit entries the service wrote: created then, paused (edited) later, from the
    // admin's usual demo IP
    const [known] = await q(
      "SELECT ip_address ip FROM audit_logs WHERE actor_user_id = ? AND ip_address IS NOT NULL LIMIT 1",
      [actor.id],
    );
    await q(
      `UPDATE audit_logs SET created_at = IF(action = ?, ?, ?), ip_address = COALESCE(ip_address, ?)
       WHERE entity_uuid = ?`,
      [AUDIT_ACTION.CMS_ITEM_CREATED, createdAt, pausedAt ?? createdAt, known?.ip ?? null, item.id],
    );

    const status = spec.paused
      ? "paused"
      : startsAt > time.runStartedAt
        ? "scheduled"
        : endsAt && endsAt < time.runStartedAt
          ? "expired"
          : "live";
    counts[status] += 1;

    // Daily stats (sponsored cards): the last 30 days it was on, weekends busier
    if (spec.stats) {
      const [perDay, clickRate] = spec.stats;
      const row = await CmsItem.findOne({ where: { uuid: item.id } });
      const firstDay = Math.max(spec.starts, -(CMS_RULES.STATS_DAYS - 1));
      const lastDay = Math.min(spec.ends ?? 0, 0, spec.paused ? -(spec.pausedDays ?? 1) : 0);
      const rows = [];
      for (let offset = firstDay; offset <= lastDay; offset += 1) {
        const day = time.day(offset);
        const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
        const weekend = weekday === 0 || weekday === 6 ? 1.6 : 1;
        // Today so far: part of a day
        const share = day === today ? 0.6 : 1;
        const impressions = Math.round(perDay * weekend * share * (0.75 + random.next() * 0.5));
        const clicks = Math.round(impressions * clickRate * (0.6 + random.next() * 0.8));
        rows.push({ itemId: row.id, day, impressions, clicks });
      }
      await models.CmsDailyStat.bulkCreate(rows);
      statRows += rows.length;
    }
  }

  const [totals] = await q(
    "SELECT SUM(impressions) impressions, SUM(clicks) clicks FROM cms_daily_stats",
  );
  return {
    items: `${CMS_ITEMS.length} (${Object.entries(counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")})`,
    "sponsored card stats": `${statRows} daily rows, ${Number(totals.impressions).toLocaleString("en-IN")} impressions, ${Number(totals.clicks).toLocaleString("en-IN")} clicks`,
  };
};

module.exports = {
  name: "cms",
  description: "home posters, announcements and sponsored cards, with their stats",
  run,
};
