import { z } from "zod";
import { templateProblem } from "./template-contracts";

export const ENTITY_TYPES = [
  "burg",
  "state",
  "province",
  "culture",
  "religion",
  "deity",
  "river",
  "lake",
  "ocean",
  "sea",
  "gulf",
  "island",
  "continent",
  "mountain",
  "forest",
  "route",
  "marker",
  "map",
  "era"
] as const;
export type NameEntity = (typeof ENTITY_TYPES)[number];

const id = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\w.-]+$/);
const language = z.string().min(2).max(40);
const text = z
  .string()
  .min(1)
  .max(1000)
  .refine(value => !/[<>\p{Cc}]/u.test(value), "Plain text is required");
const templates = z.record(id, text).superRefine((values, ctx) => {
  for (const [key, value] of Object.entries(values)) {
    const problem = templateProblem(key, value);
    if (problem) ctx.addIssue({ code: "custom", path: [key], message: problem });
  }
});
const weight = z.number().finite().min(0).max(100000);
const entry = z.object({ text, weight: weight.default(1) });
const entries = z.array(z.union([text, entry])).max(20000);
const strategy = z.object({
  kind: z.enum(["sample", "morpheme", "template", "legacy"]),
  weight: weight.default(1),
  templates: entries.optional(),
  base: z.number().int().nonnegative().optional()
});

export const lexiconSchema = z
  .object({
    id,
    name: text,
    language,
    entities: z.array(z.enum(ENTITY_TYPES)).min(1),
    style: z.string().max(80).default("default"),
    enabled: z.boolean().default(true),
    weight: weight.default(1),
    min: z.number().int().min(1).max(100).default(2),
    max: z.number().int().min(1).max(100).default(12),
    samples: entries.default([]),
    tokens: z.record(id, entries).default({}),
    strategies: z.array(strategy).min(1).max(30),
    suffixes: z.array(text).max(200).default([]),
    forbidden: z.array(text).max(1000).default([]),
    unique: z.boolean().default(true)
  })
  .refine(base => base.min <= base.max, "Minimum length exceeds maximum")
  .superRefine((base, ctx) => {
    if (!base.strategies.some(s => s.weight > 0)) ctx.addIssue({ code: "custom", message: "No enabled strategy" });
    for (const strategy of base.strategies) {
      if (strategy.kind === "sample" && !base.samples.length)
        ctx.addIssue({ code: "custom", message: "Sample strategy requires complete names" });
      if (strategy.kind === "legacy" && strategy.base === undefined)
        ctx.addIssue({ code: "custom", message: "Legacy strategy requires a base index" });
      if (["template", "morpheme"].includes(strategy.kind)) {
        if (!strategy.templates?.length) ctx.addIssue({ code: "custom", message: "Templates are required" });
        for (const item of strategy.templates ?? []) {
          const template = typeof item === "string" ? item : item.text;
          for (const match of template.matchAll(/\{([\w.-]+)\}/g)) {
            if (!base.tokens[match[1]]?.length)
              ctx.addIssue({ code: "custom", message: `Missing token pool: ${match[1]}` });
          }
        }
      }
    }
  });

export const resourcePackSchema = z
  .object({
    format: z.literal("fmg-text-resources"),
    version: z.literal(1),
    id,
    name: text,
    language,
    priority: z.number().int().min(-1000).max(1000).default(0),
    enabled: z.boolean().default(true),
    terms: z.record(id, text).default({}),
    templates: templates.default({}),
    lexicons: z.array(lexiconSchema).max(1000).default([])
  })
  .superRefine((pack, ctx) => {
    const ids = pack.lexicons.map(base => base.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Duplicate lexicon id" });
  });
export type ResourcePack = z.infer<typeof resourcePackSchema>;
export type Lexicon = z.infer<typeof lexiconSchema>;
export type WeightedText = string | { text: string; weight: number };

export const namingRuleSchema = z.object({
  language: language.optional(),
  style: z.string().max(80).optional(),
  lexicon: id.optional(),
  fallback: z.enum(["none", "language", "legacy"]).optional()
});
export type NamingRule = z.infer<typeof namingRuleSchema>;

export const textSettingsSchema = z.object({
  version: z.literal(1).default(1),
  contentLanguage: language.default("en"),
  naming: namingRuleSchema.default({ language: "legacy" }),
  nameCounters: z.record(z.string().max(160), z.number().int().nonnegative()).default({}),
  entityRules: z.record(z.string().max(120), namingRuleSchema).default({}),
  cultureRules: z.record(z.string().max(120), namingRuleSchema).default({}),
  disabled: z.array(id).default([]),
  packs: z.array(resourcePackSchema).max(100).default([]),
  overrides: z
    .record(language, z.object({ terms: z.record(id, text).default({}), templates: templates.default({}) }))
    .default({})
});
export type TextSettings = z.infer<typeof textSettingsSchema>;

export function defaultTextSettings(language = "en"): TextSettings {
  return textSettingsSchema.parse({
    contentLanguage: language,
    naming: { language: language === "en" ? "legacy" : language }
  });
}

export const RESOURCE_PACK_BYTE_LIMIT = 5_000_000;

export function resourcePackBytes(pack: ResourcePack): number {
  return new TextEncoder().encode(JSON.stringify(pack, null, 2)).byteLength;
}

export function serializeResourcePack(pack: ResourcePack): string {
  const source = JSON.stringify(resourcePackSchema.parse(pack), null, 2);
  checkResourcePackSize(source);
  return source;
}

function checkResourcePackSize(source: string): void {
  if (new TextEncoder().encode(source).byteLength > RESOURCE_PACK_BYTE_LIMIT)
    throw new Error("Resource pack exceeds 5 MB");
}

export function parseResourcePack(source: string): ResourcePack {
  checkResourcePackSize(source);
  const data: unknown = JSON.parse(source);
  const pack = resourcePackSchema.parse(data);
  checkResourcePackSize(JSON.stringify(pack, null, 2));
  return pack;
}
