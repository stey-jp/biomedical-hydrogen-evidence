import { z } from "zod";
import { ValidationError } from "../utils/validation.js";

export const id = z
  .string()
  .max(80)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const locale = z.enum(["ja", "en", "zh-Hans", "zh-Hant"]);
const term = z.union([
  z.strictObject({ diseaseId: id }),
  z
    .strictObject({
      symptomId: id.optional(),
      bodyPartId: id.optional(),
      side: z.enum(["left", "right", "bilateral"]).optional(),
    })
    .refine((t) => t.symptomId || t.bodyPartId),
]);
export const groups = z
  .array(
    z.strictObject({
      mode: z.enum(["any", "all"]),
      terms: z.array(term).min(1).max(4),
    }),
  )
  .max(6)
  .refine((g) => g.flatMap((x) => x.terms).length <= 12);
export const input = z.strictObject({
  locale: locale.optional(),
  query: z.string().max(200).optional(),
  groups: groups.optional(),
  administrationRoute: z
    .enum([
      "inhalation",
      "hydrogen_rich_water",
      "bath",
      "saline",
      "injection",
      "topical",
      "dialysis",
      "other",
    ])
    .optional(),
});
const year = z.number().int().min(1800).max(2200).optional();
export const authorInput = z.strictObject({
  query: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export const search = input.extend({
  speciesType: z.enum(["human", "animal", "in_vitro", "review", "other"]).optional(),
  studyDesign: z.string().max(80).optional(),
  condition: z.string().max(120).optional(),
  authorId: id.optional(),
  yearFrom: year,
  yearTo: year,
  humanVerifiedOnly: z.boolean().optional(),
  keywordOnly: z.boolean().optional(),
  rareDiseaseOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(20).optional(),
  cursor: z.string().min(1).max(200).optional(),
});
export const naviSearch = search.extend({
  freeFullText: z.boolean().optional(),
  hasAbstract: z.boolean().optional(),
});
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError("Invalid request.");
  return result.data;
}

export class Conflict extends Error {
  constructor(code) {
    super(code === "cursor_expired" ? "Restart pagination." : "Conflicting administration routes.");
    this.code = code;
  }
}
