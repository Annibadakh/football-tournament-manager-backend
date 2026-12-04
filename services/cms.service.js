// Home page content: posters, announcements and sponsored cards (admins), served by location
const config = require("../config/env");
const auditService = require("./audit.service");
const { AUDIT_ACTION, AUDIT_ENTITY } = require("../constants/audit.constants");
const { sequelize } = require("../models");
const cmsRepository = require("../repositories/cms.repository");
const placeRepository = require("../repositories/place.repository");
const tournamentRepository = require("../repositories/tournament.repository");
const teamRepository = require("../repositories/team.repository");
const userRepository = require("../repositories/user.repository");
const matchRepository = require("../repositories/match.repository");
const storageService = require("./storage.service");
const cmsStats = require("./cmsStats.service");
const cache = require("./cache.service");
const { isPubliclyVisible } = require("./tournamentAccess.service");
const ApiError = require("../utils/ApiError");
const { buildPaginationMeta } = require("../utils/pagination");
const { internalPath, parseCmsLink } = require("../utils/cmsLink");
const { todayInAppTimezone } = require("../utils/date");
const {
  CMS_KIND,
  CMS_RULES,
  CMS_SLOT_LIMIT,
  CMS_STATUS,
  CMS_TARGET_SCOPE,
} = require("../constants/cms.constants");
const { ENTITY_TYPE } = require("../constants/common.constants");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { UPLOAD_RULES, UPLOAD_PURPOSE } = require("../constants/upload.constants");
const { HOME_CONTENT_VERSION_KEY } = require("../constants/cache.constants");

// The cached home page includes CMS items: refresh it after every change
const refreshHome = () => cache.incr(HOME_CONTENT_VERSION_KEY);

const fieldError = (field, message) => ApiError.badRequest(message, [{ field, message }]);

// ---------- presenters ----------

const statusOf = (item, now = new Date()) => {
  if (item.endsAt && item.endsAt <= now) return CMS_STATUS.EXPIRED;
  if (!item.isActive) return CMS_STATUS.PAUSED;
  return item.startsAt > now ? CMS_STATUS.SCHEDULED : CMS_STATUS.LIVE;
};

const linkOf = (item) =>
  item.externalUrl
    ? { href: item.externalUrl, isExternal: true }
    : item.targetType
      ? { href: internalPath(item.targetType, item.targetUuid), isExternal: false }
      : null;

// What the home page gets (no admin fields)
const presentPublicItem = async (item) => ({
  id: item.uuid,
  kind: item.kind,
  title: item.title,
  body: item.body,
  imageUrl: await storageService.getReadUrl(item.imageKey),
  ctaLabel: item.ctaLabel,
  advertiser: item.kind === CMS_KIND.AD ? item.advertiser : null,
  link: linkOf(item),
});

const presentTarget = (target) => ({
  scope: target.scope,
  name: target.name,
  place: target.place ? { id: target.place.uuid, name: target.place.name } : null,
});

const presentAdminItem = async (item, totals) => ({
  ...(await presentPublicItem(item)),
  advertiser: item.advertiser,
  imageKey: item.imageKey,
  status: statusOf(item),
  startsAt: item.startsAt,
  endsAt: item.endsAt,
  sortOrder: item.sortOrder,
  isActive: item.isActive,
  // The link as it can be pasted back into the form
  linkInput: item.externalUrl ?? (item.targetType ? `${config.appUrl}${linkOf(item).href}` : ""),
  targets: (item.targets ?? []).map(presentTarget),
  totals: {
    impressions: Number(totals?.impressions ?? 0),
    clicks: Number(totals?.clicks ?? 0),
  },
  createdBy: item.creator ? { id: item.creator.uuid, fullName: item.creator.fullName } : null,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

// ---------- validation helpers ----------

// A Maidaan page must exist (and be public); tournaments are stored by their slug (never changes)
const resolveInternalTarget = async ({ targetType, targetId }) => {
  if (targetType === ENTITY_TYPE.TOURNAMENT) {
    const tournament = await tournamentRepository.findTournamentByUuidOrSlug(targetId, {
      withDetails: false,
    });
    if (!tournament || !isPubliclyVisible(tournament))
      throw fieldError("link", "That tournament doesn't exist or isn't public yet");
    return tournament.slug;
  }
  const exists =
    targetType === ENTITY_TYPE.TEAM
      ? await teamRepository.findTeamByUuid(targetId)
      : targetType === ENTITY_TYPE.PLAYER
        ? (await userRepository.findUserByUuid(targetId))?.accountStatus === ACCOUNT_STATUS.VERIFIED
        : await matchRepository.findMatchByUuid(targetId);
  if (!exists) throw fieldError("link", "That page doesn't exist");
  return targetId;
};

const resolveLink = async (input, kind) => {
  const parsed = parseCmsLink(input, config.appUrl);
  if (parsed.kind === "invalid") throw fieldError("link", parsed.message);
  if (kind === CMS_KIND.AD && parsed.kind !== "external")
    throw fieldError("link", "Sponsored cards link to the advertiser's website (https://…)");
  if (parsed.kind === "external")
    return { externalUrl: parsed.url, targetType: null, targetUuid: null };
  if (parsed.kind === "internal")
    return {
      externalUrl: null,
      targetType: parsed.targetType,
      targetUuid: await resolveInternalTarget(parsed),
    };
  return { externalUrl: null, targetType: null, targetUuid: null };
};

const TARGET_NAME = {
  [CMS_TARGET_SCOPE.CITY]: (place) => place.city ?? place.name,
  [CMS_TARGET_SCOPE.DISTRICT]: (place) => place.district,
  [CMS_TARGET_SCOPE.STATE]: (place) => place.state,
};
const SCOPE_WORD = { 1: "state", 2: "district", 3: "city" };

const resolveTargets = async (targets = []) => {
  const resolved = new Map();
  for (const { scope, placeId } of targets) {
    const place = await placeRepository.findPlaceByUuid(placeId);
    if (!place) throw fieldError("targets", "Choose places from the search");
    const name = TARGET_NAME[scope](place);
    if (!name) throw fieldError("targets", `${place.name} has no ${SCOPE_WORD[scope]} on record`);
    resolved.set(`${scope}:${name.toLowerCase()}`, { scope, name, placeId: place.id });
  }
  return [...resolved.values()];
};

// A new image must be one this admin just uploaded; an unchanged one is kept as is
const assertImage = async (actor, imageKey, previousKey) => {
  if (!imageKey || imageKey === previousKey) return;
  const rules = UPLOAD_RULES[UPLOAD_PURPOSE.CMS_IMAGE];
  if (!imageKey.startsWith(rules.keyPrefix(actor.uuid)))
    throw fieldError("imageKey", "Invalid image reference");
  const metadata = await storageService.getObjectMetadata(imageKey);
  if (!metadata) throw fieldError("imageKey", "Image not found. Please upload it again");
};

const assertComplete = (item) => {
  if (item.kind === CMS_KIND.POSTER && !item.imageKey)
    throw fieldError("imageKey", "Posters need an image");
  if (item.kind === CMS_KIND.AD && !item.externalUrl)
    throw fieldError("link", "Sponsored cards need the advertiser's link");
  if (item.endsAt && new Date(item.endsAt) <= new Date(item.startsAt))
    throw fieldError("endsAt", "The end must be after the start");
};

// ---------- admin ----------

const loadItem = async (uuid) => {
  const item = await cmsRepository.findItemByUuid(uuid);
  if (!item) throw ApiError.notFound("Item not found");
  return item;
};

const presentWithTotals = async (item) => {
  const [totals] = await cmsRepository.findTotals([item.id]);
  return presentAdminItem(item, totals);
};

const listItems = async ({ kind, status, page = 1, pageSize = 20 }) => {
  const { rows, count } = await cmsRepository.findItemsPage({
    kind,
    status,
    now: new Date(),
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const totals = new Map(
    (await cmsRepository.findTotals(rows.map((row) => row.id))).map((row) => [row.itemId, row]),
  );
  return {
    items: await Promise.all(rows.map((row) => presentAdminItem(row, totals.get(row.id)))),
    meta: buildPaginationMeta({ page, pageSize, total: count }),
  };
};

const getItem = async (uuid) => presentWithTotals(await loadItem(uuid));

const CMS_KIND_NAME = {
  [CMS_KIND.POSTER]: "poster",
  [CMS_KIND.ANNOUNCEMENT]: "announcement",
  [CMS_KIND.AD]: "ad",
};

const auditCmsItem = (actor, action, item, verb, { transaction, details } = {}) =>
  auditService.recordAction(
    {
      actor,
      action,
      entityType: AUDIT_ENTITY.CMS_ITEM,
      entityUuid: item.uuid,
      summary: `${verb} home ${CMS_KIND_NAME[item.kind] ?? "item"} "${item.title}"`,
      details,
    },
    { transaction },
  );

const createItem = async (actor, input) => {
  const link = await resolveLink(input.link, input.kind);
  const fields = {
    kind: input.kind,
    title: input.title,
    body: input.body ?? null,
    imageKey: input.imageKey ?? null,
    ctaLabel: input.ctaLabel ?? null,
    advertiser: input.kind === CMS_KIND.AD ? (input.advertiser ?? null) : null,
    startsAt: input.startsAt ?? new Date(),
    endsAt: input.endsAt ?? null,
    sortOrder: input.sortOrder ?? 0,
    isActive: input.isActive ?? true,
    ...link,
  };
  assertComplete(fields);
  await assertImage(actor, fields.imageKey, null);
  const targets = await resolveTargets(input.targets);
  const item = await sequelize.transaction(async (transaction) => {
    const created = await cmsRepository.createItem(
      { ...fields, createdBy: actor.id, updatedBy: actor.id },
      { transaction },
    );
    await cmsRepository.replaceTargets(created.id, targets, { transaction });
    await auditCmsItem(actor, AUDIT_ACTION.CMS_ITEM_CREATED, created, "Created", { transaction });
    return created;
  });
  await refreshHome();
  return getItem(item.uuid);
};

const updateItem = async (actor, uuid, input) => {
  const item = await loadItem(uuid);
  const changes = {};
  [
    "title",
    "body",
    "imageKey",
    "ctaLabel",
    "advertiser",
    "startsAt",
    "endsAt",
    "sortOrder",
    "isActive",
  ]
    .filter((field) => input[field] !== undefined)
    .forEach((field) => {
      changes[field] = input[field];
    });
  if (input.link !== undefined) Object.assign(changes, await resolveLink(input.link, item.kind));
  assertComplete({ ...item.get({ plain: true }), ...changes });
  await assertImage(actor, changes.imageKey, item.imageKey);
  const targets = input.targets === undefined ? null : await resolveTargets(input.targets);
  await sequelize.transaction(async (transaction) => {
    await cmsRepository.updateItem(item, { ...changes, updatedBy: actor.id }, { transaction });
    if (targets) await cmsRepository.replaceTargets(item.id, targets, { transaction });
    await auditCmsItem(actor, AUDIT_ACTION.CMS_ITEM_UPDATED, item, "Edited", {
      transaction,
      details: { fields: Object.keys(input) },
    });
  });
  await refreshHome();
  return getItem(uuid);
};

const deleteItem = async (actor, uuid) => {
  const item = await loadItem(uuid);
  await cmsRepository.deleteItem(item);
  await auditCmsItem(actor, AUDIT_ACTION.CMS_ITEM_DELETED, item, "Deleted");
  await refreshHome();
  return null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const getItemStats = async (uuid) => {
  const item = await loadItem(uuid);
  const fromDay = todayInAppTimezone(new Date(Date.now() - (CMS_RULES.STATS_DAYS - 1) * DAY_MS));
  const rows = await cmsRepository.findDailyStats(item.id, fromDay);
  const byDay = new Map(rows.map((row) => [String(row.day), row]));
  const days = Array.from({ length: CMS_RULES.STATS_DAYS }, (_, index) => {
    const day = todayInAppTimezone(
      new Date(Date.now() - (CMS_RULES.STATS_DAYS - 1 - index) * DAY_MS),
    );
    const row = byDay.get(day);
    return { day, impressions: row?.impressions ?? 0, clicks: row?.clicks ?? 0 };
  });
  const impressions = days.reduce((sum, d) => sum + d.impressions, 0);
  const clicks = days.reduce((sum, d) => sum + d.clicks, 0);
  return {
    days,
    impressions,
    clicks,
    clickRate: impressions ? Math.round((clicks / impressions) * 10000) / 100 : 0,
  };
};

// ---------- serving ----------

const matchesLocation = (item, location) => {
  if (!item.targets?.length) return true;
  if (!location) return false;
  const wanted = {
    [CMS_TARGET_SCOPE.STATE]: location.state,
    [CMS_TARGET_SCOPE.DISTRICT]: location.district,
    [CMS_TARGET_SCOPE.CITY]: location.city,
  };
  return item.targets.some(
    (target) =>
      wanted[target.scope] && wanted[target.scope].toLowerCase() === target.name.toLowerCase(),
  );
};

// Items for the home page at this location, at most CMS_SLOT_LIMIT per kind, in admin order
const pickServingItems = (items, location) => {
  const picked = { [CMS_KIND.POSTER]: [], [CMS_KIND.ANNOUNCEMENT]: [], [CMS_KIND.AD]: [] };
  items
    .filter((item) => matchesLocation(item, location))
    .forEach((item) => {
      if (picked[item.kind].length < CMS_SLOT_LIMIT[item.kind]) picked[item.kind].push(item);
    });
  return picked;
};

const getServingContent = async (location) => {
  const picked = pickServingItems(await cmsRepository.findServingItems(new Date()), location);
  const present = (list) => Promise.all(list.map(presentPublicItem));
  return {
    posters: await present(picked[CMS_KIND.POSTER]),
    announcements: await present(picked[CMS_KIND.ANNOUNCEMENT]),
    ads: await present(picked[CMS_KIND.AD]),
  };
};

// ---------- counting ----------

const recordImpressions = async (uuids) => {
  const rows = await cmsRepository.findItemIdsByUuids([...new Set(uuids)], {
    kinds: [CMS_KIND.AD],
  });
  await cmsStats.countImpressions(rows.map((row) => row.id));
};

// Click on a sponsored (or any linked) card: count it, then send the browser on
const recordClick = async (uuid) => {
  const item = await cmsRepository.findItemByUuid(uuid);
  const link = item && linkOf(item);
  if (!link) throw ApiError.notFound("Link not found");
  if (item.kind === CMS_KIND.AD) await cmsStats.countClick(item.id);
  return link.isExternal ? link.href : `${config.appUrl}${link.href}`;
};

module.exports = {
  statusOf,
  matchesLocation,
  pickServingItems,
  listItems,
  getItem,
  createItem,
  updateItem,
  deleteItem,
  getItemStats,
  getServingContent,
  recordImpressions,
  recordClick,
};
