import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { DrizzleDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";

const KEYLEN = 64;
// Timing-equal dummy work so unknown-user and wrong-password login take the
// same path — no enumeration via response shape or latency (contracts/api.md).
const DUMMY_HASH = "scrypt:" + "0".repeat(32) + ":" + "0".repeat(128);

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(stored: string, password: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}

/** Always performs a scrypt verify so unknown users cost the same as real ones. */
export function verifyLogin(
  stored: string | undefined,
  password: string,
): boolean {
  if (!stored) {
    verifyPassword(DUMMY_HASH, password);
    return false;
  }
  return verifyPassword(stored, password);
}

/** Idempotent boot-time upsert: insert missing user, rehash when env password changed. */
export async function seedUser(db: DrizzleDb, username: string, password: string): Promise<string> {
  const found = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const row = found[0];
  if (!row) {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      username,
      passwordHash: hashPassword(password),
      createdAt: Date.now(),
    });
    return id;
  }
  if (!verifyPassword(row.passwordHash, password)) {
    await db
      .update(users)
      .set({ passwordHash: hashPassword(password) })
      .where(eq(users.id, row.id));
  }
  return row.id;
}
