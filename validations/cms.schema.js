const { z } = require("zod");
const { CMS_KIND, CMS_RULES, CMS_STATUS, CMS_TARGET_SCOPE } = require("../constants/cms.constants");

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

const targetSchema = z.object({
  scope: z.enum(CMS_TARGET_SCOPE, "Choose city, district or state"),
  placeId: z.uuid("Choose a place from the search"),
});

const itemFields = {
  title: z.string().trim().min(CMS_RULES.TITLE_MIN).max(CMS_RULES.TITLE_MAX),
  body: optionalText(CMS_RULES.BODY_MAX),
  imageKey: z.string().trim().max(255).nullable().optional(),
  ctaLabel: optionalText(CMS_RULES.CTA_MAX),
  advertiser: optionalText(CMS_RULES.ADVERTISER_MAX),
  // A Maidaan page link/path or an external https URL; empty = no link
  link: z.string().trim().max(CMS_RULES.URL_MAX).optional(),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  sortOrder: z.number().int().min(-999).max(999).optional(),
  isActive: z.boolean().optional(),
  targets: z.array(targetSchema).max(CMS_RULES.MAX_TARGETS).optional(),
};

const createItemSchema = z.object({ kind: z.enum(CMS_KIND, "Choose a type"), ...itemFields });

const updateItemSchema = z
  .object(itemFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Nothing to update");

const listItemsQuerySchema = z.object({
  kind: z.coerce.number().pipe(z.enum(CMS_KIND)).optional(),
  status: z.enum(Object.values(CMS_STATUS)).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const itemParamSchema = z.object({ itemId: z.uuid() });

const impressionsSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(CMS_RULES.MAX_IMPRESSION_IDS),
});

const citiesQuerySchema = z.object({ search: z.string().trim().max(60).optional() });

const homeQuerySchema = z
  .object({
    placeId: z.uuid().optional(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
  })
  .refine((query) => (query.latitude == null) === (query.longitude == null), {
    message: "Send both latitude and longitude",
    path: ["latitude"],
  });

module.exports = {
  createItemSchema,
  updateItemSchema,
  listItemsQuerySchema,
  itemParamSchema,
  impressionsSchema,
  homeQuerySchema,
  citiesQuerySchema,
};
