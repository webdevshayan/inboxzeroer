import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { getEnv } from "@/lib/env";
import * as schema from "./schema";

type RawClient = ReturnType<typeof createClient>;
export type DrizzleDb = ReturnType<typeof makeDb>;
export { schema };

function makeDb(client: RawClient) {
  return drizzle(client, { schema });
}

let cached: { url: string; db: DrizzleDb } | null = null;

/** Memoized per DATABASE_URL so tests can point each file at an isolated DB. */
export function getDb(): DrizzleDb {
  const { DATABASE_URL, DATABASE_AUTH_TOKEN } = getEnv();
  if (cached?.url === DATABASE_URL) return cached.db;
  const client = createClient({
    url: DATABASE_URL,
    authToken: DATABASE_AUTH_TOKEN,
  });
  // Enforce FK cascades locally (file: DBs default to foreign_keys=off).
  void client.execute("PRAGMA foreign_keys = ON;");
  const db = makeDb(client);
  cached = { url: DATABASE_URL, db };
  return db;
}

/** Raw libsql client behind the drizzle instance (pragma / raw SQL in tests). */
export function getRawClient(): RawClient {
  return (getDb() as unknown as { $client: RawClient }).$client;
}

/** Awaited FK enforcement — used by tests and the migrator path. */
export async function enableForeignKeys(): Promise<void> {
  await getRawClient().execute("PRAGMA foreign_keys = ON;");
}

/** Test-only: drop the memoized client so a new DATABASE_URL is picked up. */
export function resetDbCache(): void {
  cached = null;
}
