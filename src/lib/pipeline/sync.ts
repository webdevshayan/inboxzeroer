import { and, eq, isNull, ne } from "drizzle-orm";
import type { DrizzleDb } from "@/lib/db/client";
import { drafts, emails, rules as rulesTable } from "@/lib/db/schema";
import type { ImapAccount, ImapSession, ImapSessionFactory } from "@/lib/imap/client";
import { ImapUnreachableError } from "@/lib/imap/client";
import { extractSnippet } from "@/lib/mail/snippet";
import type { ClassifyFn } from "@/lib/llm/classify";
import { ClassifyStepError } from "@/lib/llm/classify";
import type { DraftFn } from "@/lib/llm/draft";
import { DraftStepError } from "@/lib/llm/draft";
import { rateLimit } from "@/lib/ratelimit";
import { getEnv } from "@/lib/env";
import {
  ARCHIVE_LABEL,
  matchesAutoArchive,
  parseRuleConfig,
  type AutoArchiveRule,
  type LabelRule,
  type StoredRule,
} from "./rules";

export const SYNC_BUDGET_MS = 60_000; // documented per plan.md M3
export const SNIPPET_CHUNK_BYTES = 2048; // bounded text-part chunk, memory-only
const CLASSIFY_BUDGET_PER_MIN = 30;

export interface SyncDeps {
  imapFactory: ImapSessionFactory;
  classify: ClassifyFn;
  draft: DraftFn;
}

export interface SyncResult {
  synced: number;
  labeled: number;
  failed: number;
}

export class SyncImapError extends ImapUnreachableError {}

export async function loadRules(db: DrizzleDb, userId: string): Promise<StoredRule[]> {
  const rows = await db.select().from(rulesTable).where(eq(rulesTable.userId, userId));
  const out: StoredRule[] = [];
  for (const row of rows) {
    try {
      out.push({
        id: row.id,
        type: row.type,
        config: parseRuleConfig(row.type, JSON.parse(row.configJson)),
      });
    } catch {
      // malformed stored config is skipped defensively (write path validates)
    }
  }
  return out;
}

function autoArchiveHit(rules: StoredRule[], sender: string, subject: string) {
  return rules.find(
    (r): r is StoredRule & { config: AutoArchiveRule } =>
      r.type === "auto_archive" && matchesAutoArchive(r.config as AutoArchiveRule, sender, subject),
  );
}

async function labelOne(
  db: DrizzleDb,
  userId: string,
  emailId: string,
  input: { sender: string; subject: string; snippet: string },
  rules: StoredRule[],
  deps: SyncDeps,
): Promise<"labeled" | "failed"> {
  const budget = rateLimit(`classify:${userId}`, CLASSIFY_BUDGET_PER_MIN, 60_000);
  if (!budget.ok) return "failed"; // 31st+ classification in a minute skips this run
  const vocab = rules
    .filter((r): r is StoredRule & { config: LabelRule } => r.type === "label")
    .map((r) => r.config.name);
  const result = await deps.classify(input, vocab);
  await db.update(emails).set({ labelAuto: result.label }).where(eq(emails.id, emailId));
  return "labeled";
}

/** Label one pending email: archive rules first (zero LLM), then classify. */
async function labelPendingRow(
  db: DrizzleDb,
  userId: string,
  row: typeof emails.$inferSelect,
  rules: StoredRule[],
  deps: SyncDeps,
  start: number,
): Promise<"labeled" | "failed"> {
  if (autoArchiveHit(rules, row.sender, row.subject)) {
    await db.update(emails).set({ labelAuto: ARCHIVE_LABEL }).where(eq(emails.id, row.id));
    return "labeled";
  }
  if (Date.now() - start > SYNC_BUDGET_MS) {
    return "failed"; // budget exhausted — retried on the next sync
  }
  try {
    return await labelOne(
      db,
      userId,
      row.id,
      { sender: row.sender, subject: row.subject, snippet: row.snippet }, // triage fields ONLY
      rules,
      deps,
    );
  } catch (err) {
    if (!(err instanceof ClassifyStepError)) throw err;
    return "failed"; // label stays NULL, email retried next sync
  }
}

/** Classify emails still missing a label: archive rules first (zero LLM calls). */
async function labelPending(
  db: DrizzleDb,
  userId: string,
  accountId: string,
  rules: StoredRule[],
  deps: SyncDeps,
  start: number,
): Promise<{ labeled: number; failed: number }> {
  const pending = await db
    .select()
    .from(emails)
    .where(and(eq(emails.accountId, accountId), isNull(emails.labelAuto)));
  let labeled = 0;
  let failed = 0;
  for (const row of pending) {
    if ((await labelPendingRow(db, userId, row, rules, deps, start)) === "labeled") labeled += 1;
    else failed += 1; // budget skip: counted, retried next sync
  }
  return { labeled, failed };
}

/** Draft one email + transactional draft_id linkage; false = step failure. */
async function draftOneEmail(
  db: DrizzleDb,
  email: typeof emails.$inferSelect,
  deps: SyncDeps,
): Promise<boolean> {
  try {
    const { body } = await deps.draft({
      sender: email.sender,
      subject: email.subject,
      snippet: email.snippet,
    });
    const draftId = crypto.randomUUID(), now = Date.now();
    // Bidirectional invariant: one transaction writes draft + emails.draft_id.
    await db.transaction(async (tx) => {
      await tx.insert(drafts).values({
        id: draftId,
        emailId: email.id,
        body,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      });
      await tx.update(emails).set({ draftId }).where(eq(emails.id, email.id));
    });
    return true;
  } catch (err) {
    if (!(err instanceof DraftStepError)) throw err;
    return false; // no draft row written on failure
  }
}

/** Draft every classified non-archived email lacking one; failures degrade only. */
async function draftForClassified(db: DrizzleDb, accountId: string, deps: SyncDeps): Promise<number> {
  const targets = await db
    .select()
    .from(emails)
    .where(
      and(
        eq(emails.accountId, accountId),
        isNull(emails.draftId),
        ne(emails.labelAuto, ARCHIVE_LABEL),
      ),
    );
  let failed = 0;
  for (const row of targets) {
    if (!row.labelAuto) continue; // NULL label rows are excluded by ne() — safety net
    if (!(await draftOneEmail(db, row, deps))) failed += 1;
  }
  return failed;
}

/** One read-only IMAP pass: metadata-only fetch, snippet extraction, upsert. */
async function fetchAndPersist(
  db: DrizzleDb,
  account: ImapAccount & { id: string },
  session: ImapSession,
): Promise<number> {
  const since = new Date(Date.now() - getEnv().SYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  await session.connect();
  await session.examineInbox(); // EXAMINE — read-only, no STORE anywhere
  const uids = await session.searchUnseenSince(since);
  if (uids.length === 0) return 0;
  let inserted = 0;
  for (const meta of await session.fetchMeta(uids)) {
    const chunk = await session.fetchTextChunk(meta.uid, SNIPPET_CHUNK_BYTES);
    const rows = await db
      .insert(emails)
      .values({
        id: crypto.randomUUID(),
        accountId: account.id,
        uid: meta.uid,
        sender: meta.sender,
        subject: meta.subject,
        snippet: extractSnippet(chunk),
        receivedAt: meta.receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: emails.id });
    inserted += rows.length;
  }
  return inserted;
}

export async function runSync(
  db: DrizzleDb,
  userId: string,
  account: ImapAccount & { id: string },
  deps: SyncDeps,
): Promise<SyncResult> {
  const start = Date.now();
  const session = deps.imapFactory(account);
  let synced = 0;
  try {
    synced = await fetchAndPersist(db, account, session);
  } catch {
    throw new SyncImapError(); // 502 envelope — no partial results reported
  } finally {
    await session.logout();
  }
  const rules = await loadRules(db, userId);
  const { labeled, failed } = await labelPending(db, userId, account.id, rules, deps, start);
  const draftFailed = await draftForClassified(db, account.id, deps);
  return { synced, labeled, failed: failed + draftFailed };
}
