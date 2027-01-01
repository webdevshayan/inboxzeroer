import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { accountAad, sealSecret, openSecret } from "@/lib/crypto/sealed";
import type { ImapAccount } from "@/lib/imap/client";
import type { DrizzleDb } from "@/lib/db/client";
import { accounts } from "@/lib/db/schema";

// Accounts service: check-first create (orchestrator decision #4), AES-256-GCM
// sealing per ADR-002, response shapes that never include passwordEncrypted.

export const accountInputSchema = z.object({
  imapHost: z.string().min(1).max(255),
  imapPort: z.coerce.number().int().min(1).max(65535),
  imapUser: z.string().min(1).max(255),
  password: z.string().min(1).max(1024),
});

export type AccountInput = z.output<typeof accountInputSchema>;

export interface AccountView {
  id: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  createdAt: number;
}

type Row = typeof accounts.$inferSelect;

/** The ONLY shape an account row may take in an API response (redaction gate). */
export function toView(row: Row): AccountView {
  return {
    id: row.id,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    imapUser: row.imapUser,
    createdAt: row.createdAt,
  };
}

export function decryptPassword(row: Row): ImapAccount {
  const key = getEnv().ENCRYPTION_KEY_BYTES;
  const aad = accountAad(row.id, row.imapUser);
  return {
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    imapUser: row.imapUser,
    password: openSecret(key, row.passwordEncrypted, aad),
  };
}

export async function findAccount(db: DrizzleDb, userId: string, accountId: string) {
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .limit(1);
  return rows[0] ?? null; // null -> 404 (never 403 — IDOR contract)
}

export async function createAccount(
  db: DrizzleDb,
  userId: string,
  input: AccountInput,
  checkImap: (account: ImapAccount) => Promise<void>,
): Promise<AccountView> {
  // Check-first: verify IMAP connectivity BEFORE persisting anything.
  try {
    await checkImap({
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      imapUser: input.imapUser,
      password: input.password,
    });
  } catch {
    throw new ApiError("IMAP_UNREACHABLE", "IMAP connect or auth failed");
  }
  const id = crypto.randomUUID();
  const aad = accountAad(id, input.imapUser);
  const passwordEncrypted = sealSecret(getEnv().ENCRYPTION_KEY_BYTES, input.password, aad);
  try {
    const rows = await db
      .insert(accounts)
      .values({
        id,
        userId,
        imapHost: input.imapHost,
        imapPort: input.imapPort,
        imapUser: input.imapUser,
        passwordEncrypted,
        createdAt: Date.now(),
      })
      .returning();
    return toView(rows[0]!);
  } catch (err) {
    const e = err as Error & { cause?: Error };
    const msg = `${e?.message ?? ""} ${e?.cause?.message ?? ""}`;
    if (msg.includes("UNIQUE")) throw new ApiError("CONFLICT", "account already exists");
    throw err;
  }
}

export async function updateAccount(
  db: DrizzleDb,
  userId: string,
  accountId: string,
  patch: Partial<AccountInput>,
  checkImap: (account: ImapAccount) => Promise<void>,
): Promise<AccountView> {
  const row = await findAccount(db, userId, accountId);
  if (!row) throw new ApiError("NOT_FOUND", "unknown account");
  const next: AccountInput = {
    imapHost: patch.imapHost ?? row.imapHost,
    imapPort: patch.imapPort ?? row.imapPort,
    imapUser: patch.imapUser ?? row.imapUser,
    password: patch.password ?? openSecret(
      getEnv().ENCRYPTION_KEY_BYTES,
      row.passwordEncrypted,
      accountAad(row.id, row.imapUser),
    ),
  };
  const credentialsChanged =
    next.imapHost !== row.imapHost ||
    next.imapPort !== row.imapPort ||
    next.imapUser !== row.imapUser ||
    patch.password !== undefined;
  if (credentialsChanged) {
    try {
      await checkImap({ ...next });
    } catch {
      throw new ApiError("IMAP_UNREACHABLE", "IMAP connect or auth failed");
    }
  }
  const aad = accountAad(row.id, next.imapUser);
  const passwordEncrypted = sealSecret(getEnv().ENCRYPTION_KEY_BYTES, next.password, aad);
  try {
    const rows = await db
      .update(accounts)
      .set({
        imapHost: next.imapHost,
        imapPort: next.imapPort,
        imapUser: next.imapUser,
        passwordEncrypted,
      })
      .where(eq(accounts.id, row.id))
      .returning();
    return toView(rows[0]!);
  } catch (err) {
    const e = err as Error & { cause?: Error };
    const msg = `${e?.message ?? ""} ${e?.cause?.message ?? ""}`;
    if (msg.includes("UNIQUE")) throw new ApiError("CONFLICT", "account already exists");
    throw err;
  }
}
