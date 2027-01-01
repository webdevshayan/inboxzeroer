import { and, desc, eq, isNotNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { accounts, drafts, emails } from "@/lib/db/schema";
import { handle, json } from "@/lib/http";

// Metadata only: sender, subject, snippet, receivedAt, labelAuto, hasDraft.
// No body field exists anywhere in the schema (privacy contract).
const querySchema = z.object({
  accountId: z.string().optional(),
  label: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function cursorFilter(cursor: string) {
  const [receivedAt, id] = cursor.split(".");
  if (!receivedAt || !id || Number.isNaN(Number(receivedAt))) {
    throw new z.ZodError([{ code: "custom", message: "invalid cursor", path: ["cursor"] }]);
  }
  const at = Number(receivedAt);
  const filter = or(
    lt(emails.receivedAt, at),
    and(eq(emails.receivedAt, at), lt(emails.id, id)),
  );
  if (!filter) throw new z.ZodError([{ code: "custom", message: "invalid cursor", path: ["cursor"] }]);
  return filter;
}

function listConditions(uid: string, params: z.output<typeof querySchema>) {
  const conditions = [eq(accounts.userId, uid)];
  if (params.accountId) conditions.push(eq(emails.accountId, params.accountId));
  if (params.label) conditions.push(eq(emails.labelAuto, params.label));
  if (params.cursor) conditions.push(cursorFilter(params.cursor));
  return conditions;
}

type EmailRow = {
  id: string;
  accountId: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: number;
  labelAuto: string | null;
  hasDraft: unknown;
};

/** libsql yields integers for the is-not-null projection — normalize to booleans. */
function toItems(rawItems: EmailRow[]) {
  return rawItems.map((item) => ({ ...item, hasDraft: item.hasDraft === 1 || item.hasDraft === true }));
}

function nextPage(items: ReturnType<typeof toItems>, hasMore: boolean): string | null {
  const last = items.at(-1);
  return hasMore && last ? `${last.receivedAt}.${last.id}` : null;
}

export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const params = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const db = getDb();
    const rows = await db
      .select({
        id: emails.id,
        accountId: emails.accountId,
        sender: emails.sender,
        subject: emails.subject,
        snippet: emails.snippet,
        receivedAt: emails.receivedAt,
        labelAuto: emails.labelAuto,
        hasDraft: isNotNull(drafts.id),
      })
      .from(emails)
      .innerJoin(accounts, eq(emails.accountId, accounts.id))
      .leftJoin(drafts, eq(drafts.emailId, emails.id))
      .where(and(...listConditions(claims.uid, params)))
      .orderBy(desc(emails.receivedAt), desc(emails.id))
      .limit(params.limit + 1);
    const hasMore = rows.length > params.limit;
    const items = toItems(rows.slice(0, params.limit));
    return json({ items, nextCursor: nextPage(items, hasMore) });
  });
}
