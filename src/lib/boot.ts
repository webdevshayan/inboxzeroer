import { seedUser } from "@/lib/auth/users";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";

// Idempotent single-operator user upsert (M1). Memoized per process: the first
// auth path (login / cron digest) after boot seeds the user from env and
// rehashes when AUTH_PASSWORD changed. Boot-time env fail-fast is in
// instrumentation.ts.
let seeded: Promise<string> | null = null;

export function ensureOperatorSeeded(): Promise<string> {
  if (!seeded) {
    seeded = (async () => {
      const env = getEnv();
      return seedUser(getDb(), env.AUTH_USERNAME, env.AUTH_PASSWORD);
    })();
  }
  return seeded;
}
