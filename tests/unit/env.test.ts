import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { BootEnvError, loadEnv } from "@/lib/env";

// Gate: env — boot fails fast naming each invalid/missing var; OPENAI wins.
const base = {
  DATABASE_URL: "file:./x.db",
  AUTH_PASSWORD: "a-long-enough-password",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef",
  ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB=",
  CRON_SECRET: "cron",
  OPENROUTER_API_KEY: "sk-or",
};

describe("env validation", () => {
  it("accepts a fully valid environment", () => {
    const env = loadEnv(base);
    expect(env.AUTH_USERNAME).toBe("admin");
    expect(env.LLM_MODEL).toBe("openai/gpt-4o-mini");
    expect(env.SYNC_WINDOW_DAYS).toBe(14);
    expect(env.llmBaseUrl).toBe("https://openrouter.ai/api/v1");
    expect(env.ENCRYPTION_KEY_BYTES).toHaveLength(32);
  });

  it("names the missing required vars", () => {
    try {
      loadEnv({});
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BootEnvError);
      const message = (err as BootEnvError).message;
      expect(message).toContain("DATABASE_URL");
      expect(message).toContain("AUTH_PASSWORD");
      expect(message).toContain("SESSION_SECRET");
      expect(message).toContain("ENCRYPTION_KEY");
      expect(message).toContain("CRON_SECRET");
    }
  });

  it("fails when neither LLM key is set", () => {
    const noLlm = { ...base, OPENROUTER_API_KEY: undefined };
    expect(() => loadEnv(noLlm)).toThrow(/OPENAI_API_KEY or OPENROUTER_API_KEY/);
  });

  it("prefers OPENAI_API_KEY when both are set (ADR-001)", () => {
    const env = loadEnv({ ...base, OPENAI_API_KEY: "sk-oa" });
    expect(env.llmBaseUrl).toBe("https://api.openai.com/v1");
    expect(env.llmApiKey).toBe("sk-oa");
  });

  it("rejects a short AUTH_PASSWORD and short SESSION_SECRET by name", () => {
    expect(() => loadEnv({ ...base, AUTH_PASSWORD: "short" })).toThrow(/AUTH_PASSWORD/);
    expect(() => loadEnv({ ...base, SESSION_SECRET: "too-short" })).toThrow(/SESSION_SECRET/);
  });

  it("rejects ENCRYPTION_KEY that does not decode to 32 bytes", () => {
    expect(() => loadEnv({ ...base, ENCRYPTION_KEY: "AAA=" })).toThrow(/ENCRYPTION_KEY/);
  });

  it("accepts hex-encoded ENCRYPTION_KEY", () => {
    const hex = "ab".repeat(32);
    expect(loadEnv({ ...base, ENCRYPTION_KEY: hex }).ENCRYPTION_KEY_BYTES).toHaveLength(32);
  });

  it("requires DATABASE_AUTH_TOKEN only for libsql:// URLs", () => {
    expect(() => loadEnv({ ...base, DATABASE_URL: "libsql://prod.example.turso.io" }))
      .toThrow(/DATABASE_AUTH_TOKEN/);
    expect(() => loadEnv({ ...base, DATABASE_URL: "file:./local.db" })).not.toThrow();
  });

  it("parses SYNC_WINDOW_DAYS from env", () => {
    expect(loadEnv({ ...base, SYNC_WINDOW_DAYS: "30" }).SYNC_WINDOW_DAYS).toBe(30);
  });

  it("boot exits non-zero naming the offender (spawned, real module)", () => {
    const moduleUrl = path.resolve(__dirname, "../../src/lib/env.ts");
    const childEnv: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) childEnv[k] = v;
    }
    delete childEnv.DATABASE_URL;
    childEnv.__ENV_MODULE = moduleUrl;
    const res = spawnSync(
      process.execPath,
      ["--input-type=module", "-e",
        "const { loadEnv } = await import('file://' + process.env.__ENV_MODULE);" +
        "try { loadEnv(process.env); } catch (e) { console.error(e.message); process.exit(1); }"],
      { env: childEnv as NodeJS.ProcessEnv, encoding: "utf8" },
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("DATABASE_URL");
  });
});
