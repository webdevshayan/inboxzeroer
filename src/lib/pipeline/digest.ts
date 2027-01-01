import { and, desc, eq, inArray } from "drizzle-orm";
import type { DrizzleDb } from "@/lib/db/client";
import { accounts, drafts, emails } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { loadRules } from "./sync";
import type { VipRule } from "./rules";

// Digest is computed on demand — no digest table (schema fixed by spec).
export interface DigestDraftItem {
  id: string;
  sender: string;
  subject: string;
  body: string;
  status: "pending" | "approved" | "rejected";
}

export interface DigestPayload {
  generatedAt: number;
  labelCounts: Record<string, number>;
  vipItems: { sender: string; subject: string; labelAuto: string | null }[];
  pendingDrafts: DigestDraftItem[];
  approvedDrafts: DigestDraftItem[];
}

function userScope(userId: string) {
  return eq(accounts.userId, userId);
}

async function countLabels(db: DrizzleDb, userId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ label: emails.labelAuto })
    .from(emails)
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(userScope(userId));
  const counts: Record<string, number> = {};
  let unclassified = 0;
  for (const row of rows) {
    if (!row.label) unclassified += 1;
    else counts[row.label] = (counts[row.label] ?? 0) + 1;
  }
  if (unclassified > 0) counts["unclassified"] = unclassified;
  return counts;
}

async function vipItems(db: DrizzleDb, userId: string): Promise<DigestPayload["vipItems"]> {
  const rules = await loadRules(db, userId);
  const senders = rules
    .filter((r) => r.type === "vip_sender")
    .map((r) => (r.config as VipRule).address);
  if (senders.length === 0) return [];
  const rows = await db
    .select({
      sender: emails.sender,
      subject: emails.subject,
      labelAuto: emails.labelAuto,
    })
    .from(emails)
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(inArray(emails.sender, senders))
    .orderBy(desc(emails.receivedAt))
    .limit(50);
  return rows;
}

async function draftItems(
  db: DrizzleDb,
  userId: string,
  status: "pending" | "approved",
): Promise<DigestDraftItem[]> {
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const rows = await db
    .select({ draft: drafts, email: emails })
    .from(drafts)
    .innerJoin(emails, eq(drafts.emailId, emails.id))
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(and(eq(drafts.status, status), userScope(userId)))
    .orderBy(desc(drafts.updatedAt))
    .limit(50);
  return rows
    .filter(({ draft }) => status === "pending" || draft.updatedAt >= dayAgo)
    .map(({ draft, email }) => ({
      id: draft.id,
      sender: email.sender,
      subject: email.subject,
      body: draft.body,
      status: draft.status as DigestDraftItem["status"],
    }));
}

export async function computeDigest(db: DrizzleDb, userId: string): Promise<DigestPayload> {
  return {
    generatedAt: Date.now(),
    labelCounts: await countLabels(db, userId),
    vipItems: await vipItems(db, userId),
    pendingDrafts: await draftItems(db, userId, "pending"),
    approvedDrafts: await draftItems(db, userId, "approved"),
  };
}

/** One-line summary for logs — counts only, never sender/subject/snippet (nolog). */
export function digestSummary(payload: DigestPayload): string {
  const labels = Object.entries(payload.labelCounts)
    .map(([k, v]) => `${k}=${v}`)
    .join(",");
  return `digest: labels[${labels}] vip=${payload.vipItems.length} pending=${payload.pendingDrafts.length} approved=${payload.approvedDrafts.length}`;
}

/** Telegram text strips draft bodies — no draft bodies leave the box (ADR-003). */
export function toTelegramText(payload: DigestPayload): string {
  const lines = [`InboxZeroer digest (${new Date(payload.generatedAt).toISOString()})`];
  for (const [label, count] of Object.entries(payload.labelCounts)) {
    lines.push(`${label}: ${count}`);
  }
  for (const item of payload.vipItems) lines.push(`VIP: ${item.sender} — ${item.subject}`);
  lines.push(`Pending drafts: ${payload.pendingDrafts.length}`);
  lines.push(`Approved drafts (24h): ${payload.approvedDrafts.length}`);
  return lines.join("\n");
}

export type DigestSink = "telegram" | "dashboard";

export async function deliverDigest(payload: DigestPayload): Promise<DigestSink> {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = getEnv();
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    // Graceful degradation: payload stays on GET /api/digest (ADR-003).
    console.log(digestSummary(payload));
    return "dashboard";
  }
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: toTelegramText(payload),
    }),
  });
  if (!res.ok) throw new ApiError("INTERNAL", "digest delivery failed");
  console.log(digestSummary(payload));
  return "telegram";
}
