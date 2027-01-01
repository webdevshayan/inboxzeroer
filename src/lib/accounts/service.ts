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

/** libsql UNIQUE violations become the contract CONFLICT envelope. */
function rethrowIfConflict(err: unknown): void {
  const e = err as Error & { cause?: Error };
  const msg = `${e?.message ?? ""} ${e?.cause?.message ?? ""}`;
  if (msg.includes("UNIQUE")) throw new ApiError("CONFLICT", "account already exists");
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
    return await insertAccount(db, userId, input, passwordEncrypted, id);
  } catch (err) {
    rethrowIfConflict(err);
    throw err;
  }
}

async function insertAccount(
  db: DrizzleDb,
  userId: string,
  input: AccountInput,
  passwordEncrypted: string,
  id: string,
): Promise<AccountView> {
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
}

/** Patch + decrypt into the full next credential set. */
function mergePatch(row: Row, patch: Partial<AccountInput>): AccountInput {
  return {
    imapHost: patch.imapHost ?? row.imapHost,
    imapPort: patch.imapPort ?? row.imapPort,
    imapUser: patch.imapUser ?? row.imapUser,
    password: patch.password ?? openSecret(
      getEnv().ENCRYPTION_KEY_BYTES,
      row.passwordEncrypted,
      accountAad(row.id, row.imapUser),
    ),
  };
}

function credentialsChanged(row: Row, next: AccountInput, patch: Partial<AccountInput>): boolean {
  return (
    next.imapHost !== row.imapHost ||
    next.imapPort !== row.imapPort ||
    next.imapUser !== row.imapUser ||
    patch.password !== undefined
  );
}

async function persistAccountUpdate(
  db: DrizzleDb,
  row: Row,
  next: AccountInput,
): Promise<AccountView> {
  const aad = accountAad(row.id, next.imapUser);
  const passwordEncrypted = sealSecret(getEnv().ENCRYPTION_KEY_BYTES, next.password, aad);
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
  const next = mergePatch(row, patch);
  if (credentialsChanged(row, next, patch)) {
    try {
      await checkImap({ ...next });
    } catch {
      throw new ApiError("IMAP_UNREACHABLE", "IMAP connect or auth failed");
    }
  }
  try {
    return await persistAccountUpdate(db, row, next);
  } catch (err) {
    rethrowIfConflict(err);
    throw err;
  }
}
