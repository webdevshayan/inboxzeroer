import { z } from "zod";

/** Error thrown when boot-time env validation fails; message names each offender. */
export class BootEnvError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`invalid environment: ${problems.join("; ")}`);
    this.name = "BootEnvError";
    this.problems = problems;
  }
}

const base64urlSafe = /^[A-Za-z0-9+/=_-]+$/;

function decodeKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!base64urlSafe.test(trimmed)) {
    throw new Error("not valid base64 or hex");
  }
  const hex = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, "hex") : null;
  const decoded = hex ?? Buffer.from(trimmed, "base64");
  if (decoded.length !== 32) {
    throw new Error(`must decode to exactly 32 bytes (got ${decoded.length})`);
  }
  return decoded;
}

const base = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((u) => u.startsWith("file:") || u.startsWith("libsql:") || u.startsWith("http"),
      "must be a file:, libsql: or http(s) URL"),
  DATABASE_AUTH_TOKEN: z.string().optional(),
  AUTH_USERNAME: z.string().min(1).default("admin"),
  AUTH_PASSWORD: z.string().min(12, "must be at least 12 characters"),
  SESSION_SECRET: z.string().min(32, "must be at least 32 characters"),
  ENCRYPTION_KEY: z
    .string()
    .min(1)
    .refine((raw) => {
      try {
        decodeKey(raw);
        return true;
      } catch {
        return false;
      }
    }, "must decode to exactly 32 bytes (base64 or hex)")
    .transform(decodeKey),
  OPENAI_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().min(1).default("openai/gpt-4o-mini"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  // Telegram destination chat for the digest (ADR-003); optional — with token
  // but no chat id the run degrades to the dashboard fallback.
  TELEGRAM_CHAT_ID: z.string().optional(),
  CRON_SECRET: z.string().min(1),
  SYNC_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
});

export type AppEnv = z.output<typeof base> & {
  ENCRYPTION_KEY_BYTES: Buffer;
  llmApiKey: string;
  llmBaseUrl: string;
};

/** Pure validation entrypoint — throws BootEnvError naming the first offenders. */
export function loadEnv(raw: Record<string, string | undefined>): AppEnv {
  const problems: string[] = [];
  const missing = ["DATABASE_URL", "AUTH_PASSWORD", "SESSION_SECRET", "ENCRYPTION_KEY", "CRON_SECRET"]
    .filter((k) => !raw[k]);
  if (missing.length > 0) problems.push(`missing required env var: ${missing.join(", ")}`);
  if (!raw.OPENAI_API_KEY && !raw.OPENROUTER_API_KEY) {
    problems.push("missing LLM credentials: set OPENAI_API_KEY or OPENROUTER_API_KEY");
  }
  const url = raw.DATABASE_URL ?? "";
  if (url.startsWith("libsql:") && !raw.DATABASE_AUTH_TOKEN) {
    problems.push("missing required env var: DATABASE_AUTH_TOKEN (required for libsql://)");
  }
  const result = base.safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`invalid env var ${issue.path.join(".")}: ${issue.message}`);
    }
    throw new BootEnvError(problems);
  }
  if (problems.length > 0) throw new BootEnvError(problems);
  const parsed = result.data;
  // OPENAI_API_KEY wins when both are set (ADR-001).
  const useOpenai = Boolean(parsed.OPENAI_API_KEY);
  return {
    ...parsed,
    ENCRYPTION_KEY_BYTES: parsed.ENCRYPTION_KEY,
    llmApiKey: useOpenai ? parsed.OPENAI_API_KEY! : parsed.OPENROUTER_API_KEY!,
    llmBaseUrl: useOpenai ? "https://api.openai.com/v1" : "https://openrouter.ai/api/v1",
  };
}

let cached: AppEnv | null = null;

/** Memoized process-env resolution. First access is the fail-fast boot check. */
export function getEnv(): AppEnv {
  if (!cached) cached = loadEnv(process.env);
  return cached;
}

/** Test-only: clear the memoized env so a new process.env is picked up. */
export function resetEnvCache(): void {
  cached = null;
}
