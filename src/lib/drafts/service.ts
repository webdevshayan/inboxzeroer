import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { accounts, drafts, emails } from "@/lib/db/schema";
import { ApiError } from "@/lib/http";

// Draft transitions per plan.md M5: only pending -> approved | rejected.
const ALLOWED: Record<string, string[]> = {
  pending: ["approved", "rejected"],
  approved: [],
  rejected: [],
};

export const statusFilterSchema = z.enum(["pending", "approved", "rejected"]);

export type DraftRow = {
  draft: typeof drafts.$inferSelect;
  email: { sender: string; subject: string };
};

export async function listDrafts(userId: string, status?: "pending" | "approved" | "rejected") {
  const db = getDb();
  const conditions = [eq(accounts.userId, userId)];
  if (status) conditions.push(eq(drafts.status, status));
  const rows = await db
    .select({
      draft: drafts,
      sender: emails.sender,
      subject: emails.subject,
    })
    .from(drafts)
    .innerJoin(emails, eq(drafts.emailId, emails.id))
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(and(...conditions))
    .orderBy(desc(drafts.createdAt));
  return rows.map(({ draft, sender, subject }) => ({
    id: draft.id,
    emailId: draft.emailId,
    status: draft.status,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    sender,
    subject,
  }));
}

export async function getDraft(userId: string, draftId: string) {
  const db = getDb();
  const rows = await db
    .select({ draft: drafts })
    .from(drafts)
    .innerJoin(emails, eq(drafts.emailId, emails.id))
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(and(eq(drafts.id, draftId), eq(accounts.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new ApiError("NOT_FOUND", "unknown draft"); // 404 not 403 (IDOR)
  const d = row.draft;
  return { id: d.id, emailId: d.emailId, body: d.body, status: d.status };
}

export async function transitionDraft(
  userId: string,
  draftId: string,
  to: "approved" | "rejected",
): Promise<{ status: string }> {
  const db = getDb();
  const rows = await db
    .select({ draft: drafts })
    .from(drafts)
    .innerJoin(emails, eq(drafts.emailId, emails.id))
    .innerJoin(accounts, eq(emails.accountId, accounts.id))
    .where(and(eq(drafts.id, draftId), eq(accounts.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new ApiError("NOT_FOUND", "unknown draft");
  const current = row.draft.status;
  if (!ALLOWED[current]?.includes(to)) {
    throw new ApiError("CONFLICT", `illegal transition ${current} -> ${to}`);
  }
  await db
    .update(drafts)
    .set({ status: to, updatedAt: Date.now() })
    .where(eq(drafts.id, draftId));
  return { status: to };
}
