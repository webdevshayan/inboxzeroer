import { z } from "zod";

// Rules per contracts/data.md discriminated union. config_json validation lives
// entirely in this zod layer (orchestrator decision #2 — no json_valid CHECK).
export type RuleType = "label" | "vip_sender" | "auto_archive";

export interface LabelRule {
  type: "label";
  name: string;
}
export interface VipRule {
  type: "vip_sender";
  address: string;
}
export interface AutoArchiveRule {
  type: "auto_archive";
  pattern: string;
}
export type RuleConfig = LabelRule | VipRule | AutoArchiveRule;

export interface StoredRule {
  id: string;
  type: string;
  config: RuleConfig;
}

export const ruleConfigSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("label"),
    name: z.string().min(1).max(40),
  }),
  z.object({
    type: z.literal("vip_sender"),
    address: z.email().transform((a) => a.toLowerCase()),
  }),
  z.object({
    type: z.literal("auto_archive"),
    pattern: z.string().min(1),
  }),
]);

/** API body shape: {type, config} — config validated as a pair with type. */
export const ruleBodySchema = z.object({
  type: z.string(),
  config: z.unknown(),
}).transform((raw, ctx) => {
  const parsed = ruleConfigSchema.safeParse({ type: raw.type, ...(raw.config as object) });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: "custom", message: issue.message, path: ["config", ...issue.path] });
    }
    return z.NEVER;
  }
  return parsed.data;
});

/** Validates an existing (type, configJson) pair from the DB. */
export function parseRuleConfig(type: string, config: unknown): RuleConfig {
  return ruleConfigSchema.parse({ type, ...(config as object) });
}

/** Vocabulary = names of the user's label rules (contracts/llm.md). */
export function labelVocabulary(rules: StoredRule[]): string[] {
  return rules
    .filter((r) => r.type === "label")
    .map((r) => (r.config as LabelRule).name);
}

/** Case-insensitive substring match against sender address or subject. */
export function matchesAutoArchive(rule: AutoArchiveRule, sender: string, subject: string): boolean {
  const needle = rule.pattern.toLowerCase();
  return sender.toLowerCase().includes(needle) || subject.toLowerCase().includes(needle);
}

export function isVip(rules: StoredRule[], sender: string): boolean {
  const addr = sender.toLowerCase();
  return rules.some(
    (r) => r.type === "vip_sender" && (r.config as VipRule).address === addr,
  );
}

export const ARCHIVE_LABEL = "archive";
