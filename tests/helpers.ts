import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { enableForeignKeys, getDb, resetDbCache } from "@/lib/db/client";
import { resetEnvCache } from "@/lib/env";
import { resetRateLimits } from "@/lib/ratelimit";
import { signSession } from "@/lib/session";
import { hashPassword } from "@/lib/auth/users";
import { users } from "@/lib/db/schema";

// Per-test-file isolated environment. Each vitest file runs in its own worker
// with a fresh module registry; setupTestEnv() runs at file top level BEFORE
// the first getEnv() call, so the memoized env resolves to these values.
const TEST_ROOT = "/tmp/iz-tests";

export const TEST_PASSWORD = "correct horse battery staple";
export const TEST_USERNAME = "admin";
export const SESSION_SECRET = "unit-test-session-secret-0123456789abcdef0123456789";
export const ENCRYPTION_KEY_B64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB="; // 32 bytes
export const CRON_SECRET = "test-cron-secret";

export function setupTestEnv(name: string, overrides: Record<string, string | undefined> = {}): void {
  mkdirSync(TEST_ROOT, { recursive: true });
  const dbPath = path.join(TEST_ROOT, `${name}.db`);
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    rmSync(dbPath + suffix, { force: true });
  }
  resetEnvCache();
  resetDbCache();
  resetRateLimits();
  process.env.DATABASE_URL = `file:${dbPath}`;
  delete process.env.DATABASE_AUTH_TOKEN;
  process.env.AUTH_USERNAME = TEST_USERNAME;
  process.env.AUTH_PASSWORD = TEST_PASSWORD;
  process.env.SESSION_SECRET = SESSION_SECRET;
  process.env.ENCRYPTION_KEY = ENCRYPTION_KEY_B64;
  process.env.CRON_SECRET = CRON_SECRET;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  // A dummy LLM key keeps boot validation satisfied; no test transport ever
  // contacts a real provider unless the real-LLM test explicitly enables it.
  delete process.env.OPENAI_API_KEY;
  process.env.OPENROUTER_API_KEY = "dummy-test-key-not-used-for-network";
  process.env.LLM_MODEL = "test-model";
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

export async function ensureMigrated(): Promise<void> {
  await enableForeignKeys();
  await migrate(getDb(), { migrationsFolder: "drizzle" });
}

export interface ApiOptions {
  body?: unknown;
  cookie?: string;
  ip?: string;
  bearer?: string;
}

export function api(method: string, pathname: string, opts: ApiOptions = {}): Request {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers["cookie"] = opts.cookie;
  if (opts.ip) headers["x-forwarded-for"] = opts.ip;
  if (opts.bearer) headers["authorization"] = `Bearer ${opts.bearer}`;
  return new Request(`http://test.local${pathname}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export function cookieFrom(res: Response, name = "iz_session"): string {
  const header = res.headers.get("set-cookie") ?? "";
  for (const part of header.split(";")) {
    const [pair, ...flags] = part.trim().split("=");
    if (pair === name) return `${name}=${flags.join("=")}`;
    void flags;
  }
  throw new Error(`cookie ${name} not found in Set-Cookie: ${header}`);
}

export async function loginSession(username: string, password: string, ip = "10.9.9.9"): Promise<string> {
  const { POST } = await import("@/app/api/auth/login/route");
  const res = await POST(api("POST", "/api/auth/login", { body: { username, password }, ip }));
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return cookieFrom(res);
}

export async function mintSession(uid: string): Promise<string> {
  const token = await signSession(uid, SESSION_SECRET);
  return `iz_session=${token}`;
}

/** Insert a user row directly (used for multi-user IDOR scenarios). */
export async function seedUserRow(username: string, password: string): Promise<string> {
  const id = crypto.randomUUID();
  await getDb().insert(users).values({
    id,
    username,
    passwordHash: hashPassword(password),
    createdAt: Date.now(),
  });
  return id;
}
