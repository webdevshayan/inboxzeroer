import { describe, expect, it } from "vitest";
import {
  isVip,
  labelVocabulary,
  matchesAutoArchive,
  parseRuleConfig,
  ruleBodySchema,
  type AutoArchiveRule,
  type LabelRule,
  type StoredRule,
  type VipRule,
} from "@/lib/pipeline/rules";

// Gate: rules — discriminated-union config validation, engine semantics,
// precedence helpers (auto_archive beats LLM, vip flags digest inclusion).
const rule = (id: string, type: string, config: object): StoredRule => ({
  id,
  type,
  config: parseRuleConfig(type, config),
});

describe("rule config union (zod-only validation)", () => {
  it("valid label config", () => {
    expect(parseRuleConfig("label", { name: "finance" })).toEqual({ type: "label", name: "finance" });
  });

  it("label name must be 1..40 chars", () => {
    expect(() => parseRuleConfig("label", { name: "" })).toThrow();
    expect(() => parseRuleConfig("label", { name: "x".repeat(41) })).toThrow();
  });

  it("vip_sender lowercases and validates the address", () => {
    expect(parseRuleConfig("vip_sender", { address: "Boss@Example.COM" }))
      .toEqual({ type: "vip_sender", address: "boss@example.com" });
    expect(() => parseRuleConfig("vip_sender", { address: "not-an-email" })).toThrow();
  });

  it("auto_archive needs a non-empty pattern", () => {
    expect(() => parseRuleConfig("auto_archive", { pattern: "" })).toThrow();
    expect(parseRuleConfig("auto_archive", { pattern: "newsletter" })).toBeTruthy();
  });

  it("unknown type is rejected", () => {
    expect(() => parseRuleConfig("banana", { x: 1 })).toThrow();
  });

  it("API body {type, config} validates as a pair", () => {
    const ok = ruleBodySchema.parse({ type: "label", config: { name: "work" } });
    expect(ok).toEqual({ type: "label", name: "work" });
    expect(() => ruleBodySchema.parse({ type: "label", config: { address: "a@b.co" } })).toThrow();
    expect(() => ruleBodySchema.parse({ type: "vip_sender", config: { name: "nope" } })).toThrow();
  });
});

describe("rule engine", () => {
  const rules: StoredRule[] = [
    rule("r1", "label", { name: "finance" }),
    rule("r2", "label", { name: "personal" }),
    rule("r3", "vip_sender", { address: "vip@example.com" }),
    rule("r4", "auto_archive", { pattern: "unsubscribe" }),
  ];

  it("label rules build the classification vocabulary", () => {
    expect(labelVocabulary(rules)).toEqual(["finance", "personal"]);
  });

  it("auto_archive matches sender or subject case-insensitively", () => {
    const rule4 = rules[3]!;
    const archive = rule4.config as AutoArchiveRule;
    expect(matchesAutoArchive(archive, "news@bulk.example.com", "hello")).toBe(false);
    expect(matchesAutoArchive(archive, "bulk@x.com", "Please UNSUBSCRIBE here")).toBe(true);
    expect(matchesAutoArchive(archive, "marketing+unsubscribe@x.com", "hi")).toBe(true);
  });

  it("vip detection is exact-address, case-insensitive", () => {
    expect(isVip(rules, "VIP@example.com")).toBe(true);
    expect(isVip(rules, "vip2@example.com")).toBe(false);
    expect(isVip([], "vip@example.com")).toBe(false);
    void (rules[2]!.config as VipRule);
  });

  it("label config objects keep the documented shape", () => {
    expect((rules[0]!.config as LabelRule).name).toBe("finance");
    expect((rules[2]!.config as VipRule).address).toBe("vip@example.com");
  });
});
