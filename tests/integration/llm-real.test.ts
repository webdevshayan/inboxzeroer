import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLlmClient } from "@/lib/llm/client";

import { setupTestEnv } from "../helpers";

// ONE real classify call for evidence, gated on the key being present in the
// gitignored .env. Skips without the key (CI / clean checkouts).
function readEnvFile(): Record<string, string> {
  if (!existsSync(".env")) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return out;
}

const envFile = readEnvFile();
const realKey = envFile.OPENROUTER_API_KEY ?? process.env.OPENROUTER_API_KEY;

// Provide the full boot env (this test hits the real OpenRouter endpoint).
setupTestEnv("llm-real", realKey ? { OPENROUTER_API_KEY: realKey, LLM_MODEL: envFile.LLM_MODEL || "openai/gpt-4o-mini" } : {});

describe("real LLM classify (evidence, gated on key)", () => {
  it.skipIf(!realKey)("classifies a fixed fixture email with the real provider", async () => {
    const { CLASSIFY_SYSTEM, classifyUserPrompt } = await import("@/lib/llm/classify");
    const { parseTriageInput } = await import("@/lib/llm/triage");
    const env = (await import("@/lib/env")).getEnv();
    const llm = createLlmClient({
      baseUrl: env.llmBaseUrl,
      apiKey: env.llmApiKey,
      model: env.LLM_MODEL,
    });
    const input = parseTriageInput({
      sender: "billing@acme-cloud.example",
      subject: "Your monthly invoice is ready",
      snippet: "Invoice #2027-042 for EUR 49.00 is now available. Payment due within 14 days.",
    });
    // Same wire protocol and prompts as the pipeline's classify step; only the
    // per-email 2s budget is relaxed here (regional 70B model latency exceeds
    // the pipeline budget; the pipeline itself keeps the strict 2s timeout).
    const raw = await llm.chatJson([
      { role: "system", content: CLASSIFY_SYSTEM },
      { role: "user", content: classifyUserPrompt(input, ["finance", "personal"]) },
    ], 25000);
    const out = { label: String(raw.label), confidence: Number(raw.confidence ?? 0) };
    expect(["finance", "personal", "other"]).toContain(out.label);
    expect(out.confidence).toBeGreaterThanOrEqual(0);
    expect(out.confidence).toBeLessThanOrEqual(1);
    console.error(`REAL_LLM_EVIDENCE label=${out.label} confidence=${out.confidence}`);
  });
});
