import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const points = z.number().int().min(0);

// "Series A" / "series_a" / "Series-A" all become "series_a", so icp.yaml keys
// don't have to match Apollo's capitalisation exactly.
export function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

const Signal = z.object({ weight: points, unknown: points });

const Scoring = z.object({
  company_size: Signal.extend({
    bands: z.array(z.object({ min: points, max: points.nullable(), points })).min(1),
  }),
  industry: Signal.extend({ other: points, target: z.array(z.string().trim().toLowerCase()).min(1) }),
  seniority: Signal.extend({ levels: z.record(z.string(), points) }),
  role: Signal.extend({ other: points, keywords: z.array(z.string().trim().toLowerCase()).min(1) }),
  funding: Signal.extend({
    other: points,
    stages: z.record(z.string(), points).transform((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [slug(k), v]))),
    // At companies this big, unknown funding (or one of these stages) scores `points`.
    mature_company: z
      .object({ employees_at_least: points, points, stages: z.array(z.string().transform(slug)).default([]) })
      .strict()
      .optional(),
  }),
});

export type Scoring = z.infer<typeof Scoring>;

export const FOLLOWUP_PLACEHOLDERS = ["first_name", "company", "title", "need", "sender_name", "product_name"] as const;

// Every {{placeholder}} must be one we know how to fill.
const templateText = z.string().min(1).superRefine((text, ctx) => {
  for (const [, key] of text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
    if (!(FOLLOWUP_PLACEHOLDERS as readonly string[]).includes(key)) {
      ctx.addIssue({ code: "custom", message: `unknown placeholder {{${key}}}; use one of ${FOLLOWUP_PLACEHOLDERS.join(", ")}` });
    }
  }
});

// What a path does in place of the form. One of four action types.
const text = z.string().min(1);
const button = { button_label: text.optional(), button_url: text.optional() };
export const ResultActionConfig = z.discriminatedUnion("type", [
  z.object({ type: z.literal("embed"), headline: text, message: text, cal_link: text.optional() }).strict(),
  z.object({ type: z.literal("message"), headline: text, message: text, ...button }).strict(),
  z.object({ type: z.literal("redirect"), url: text, headline: text.default("One moment..."), message: text.optional() }).strict(),
  z.object({
    type: z.literal("reject"),
    headline: text,
    message: text,
    ...button,
    link_label: text.optional(),
    link_url: text.optional(),
    personal_email_retry: text.optional(),
  }).strict(),
]);
export type ResultActionConfig = z.infer<typeof ResultActionConfig>;

// One small Claude call: which model, how big, and how long to wait.
const AiCall = z.object({
  use_ai: z.boolean(),
  model: z.string().min(1),
  max_tokens: z.number().int().min(16).max(400),
  timeout_ms: z.number().int().positive(),
});

// The form's message field: a rule-based keyword bonus, and a Claude reader
// that only adds information (use case, buying signal) and never routes.
const MessageConfig = z.object({
  bonus_points: points.max(20),
  bonus_keywords: z.array(z.string().trim().toLowerCase().min(1)).min(1),
  reader: AiCall,
});

// No signal may award more than its weight, and the weights must total 100,
// so a score always lands in 0-100 and means the same thing after edits.
function checkScoring(scoring: Scoring, ctx: z.RefinementCtx) {
  const total = Object.values(scoring).reduce((sum, s) => sum + s.weight, 0);
  if (total !== 100) ctx.addIssue({ code: "custom", path: [], message: `weights add up to ${total}, they must add up to 100` });

  for (const [name, signal] of Object.entries(scoring)) {
    const awards: number[] = [signal.unknown];
    if ("other" in signal) awards.push(signal.other);
    if ("bands" in signal) awards.push(...signal.bands.map((b) => b.points));
    if ("levels" in signal) awards.push(...Object.values(signal.levels));
    if ("stages" in signal) awards.push(...Object.values(signal.stages));
    if ("mature_company" in signal && signal.mature_company) awards.push(signal.mature_company.points);
    const max = Math.max(...awards);
    if (max > signal.weight) {
      ctx.addIssue({ code: "custom", path: [name], message: `awards ${max} points but its weight is only ${signal.weight}` });
    }
  }
}

// The shape icp.yaml must have. A typo in the file fails loudly at startup
// with the exact key that's wrong, instead of silently mis-scoring leads.
export const IcpConfig = z
  .object({
    enrichment: z.enum(["apollo", "clay"]),
    limits: z.object({
      max_enrichments_per_day: z.number().int().min(0),
      apollo_timeout_ms: z.number().int().positive(),
      clay_timeout_ms: z.number().int().positive(),
      cache_days: z.number().int().min(0),
    }),
    personal_email_domains: z.array(z.string().trim().toLowerCase()),
    thresholds: z.object({ great: points.max(100), okay: points.max(100) }),
    path_caps: z
      .array(
        z.object({
          name: z.string().min(1),
          when: z
            .object({
              seniority: z.array(z.string().transform(slug)).min(1).optional(),
              employees_below: z.number().int().positive().optional(),
              employees_above: z.number().int().min(0).optional(),
              industry_in: z.array(z.string().trim().toLowerCase()).min(1).optional(),
              industry_not_in: z.array(z.string().trim().toLowerCase()).min(1).optional(),
            })
            .strict()
            .refine((w) => Object.keys(w).length > 0, "needs at least one condition"),
          max_path: z.enum(["okay", "bad"]),
        }),
      )
      .default([]),
    scoring: Scoring.superRefine(checkScoring),
    message: MessageConfig.optional(),
    actions: z.object({ great: ResultActionConfig, okay: ResultActionConfig, bad: ResultActionConfig }),
    followups: z.object({
      writer: z.enum(["template", "ai"]),
      sender_name: z.string().min(1),
      product_name: z.string().min(1),
      need_fallback: z.string().min(1),
      emails: z
        .array(z.object({ send_after_days: z.number().int().min(0), subject: templateText, body: templateText }))
        .length(3, "exactly 3 follow-up emails"),
    }),
    reason: AiCall,
    pricing: z.object({
      apollo_credit_usd: z.number().min(0),
      ai_input_per_mtok: z.number().min(0),
      ai_output_per_mtok: z.number().min(0),
      clay_credits_per_lead: z.number().min(0),
      clay_credit_usd: z.number().min(0),
    }),
  })
  .refine((c) => c.thresholds.okay < c.thresholds.great, {
    path: ["thresholds"],
    message: "okay must be lower than great",
  });

export type IcpConfig = z.infer<typeof IcpConfig>;

export function parseConfig(text: string): IcpConfig {
  const result = IcpConfig.safeParse(parse(text));
  if (!result.success) {
    throw new Error(`icp.yaml is invalid:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

// forms.yaml: which ICP config each form ID uses.
const configFile = z
  .string()
  .regex(/^[\w./-]+\.ya?ml$/, "must be a .yaml file path")
  .refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "must be a path inside the project");

export const FormsConfig = z.object({
  default: configFile,
  forms: z.record(z.string().min(1), configFile).default({}),
});
export type FormsConfig = z.infer<typeof FormsConfig>;

export function parseFormsConfig(text: string): FormsConfig {
  const result = FormsConfig.safeParse(parse(text));
  if (!result.success) throw new Error(`forms.yaml is invalid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

// Unknown or missing form ids fall back to the default config. The id comes
// from the browser, so it can only ever pick a file listed in forms.yaml.
export function configFileFor(formId: string | undefined, forms: FormsConfig): string {
  return (formId && Object.hasOwn(forms.forms, formId) ? forms.forms[formId] : undefined) ?? forms.default;
}

let formsCache: FormsConfig | undefined;
const configCache = new Map<string, IcpConfig>();

function loadFormsConfig(root: string): FormsConfig {
  if (!formsCache) {
    const file = path.join(root, "forms.yaml");
    formsCache = existsSync(file) ? parseFormsConfig(readFileSync(file, "utf8")) : { default: "icp.yaml", forms: {} };
  }
  return formsCache;
}

// The ICP config for a form, read once per server instance.
export function loadConfig(formId?: string, root = process.cwd()): IcpConfig {
  const file = configFileFor(formId, loadFormsConfig(root));
  let config = configCache.get(file);
  if (!config) {
    config = parseConfig(readFileSync(path.join(root, file), "utf8"));
    configCache.set(file, config);
  }
  return config;
}
