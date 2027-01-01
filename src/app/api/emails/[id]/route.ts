import { and, eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { accounts, emails } from "@/lib/db/schema";
import { ApiError, handle, json } from "@/lib/http";

// Metadata only — never includes a body field (contracts/api.md).
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    const rows = await getDb()
      .select({
        id: emails.id,
        accountId: emails.accountId,
        sender: emails.sender,
        subject: emails.subject,
        snippet: emails.snippet,
        receivedAt: emails.receivedAt,
        labelAuto: emails.labelAuto,
        draftId: emails.draftId,
      })
      .from(emails)
      .innerJoin(accounts, eq(emails.accountId, accounts.id))
      .where(and(eq(emails.id, id), eq(accounts.userId, claims.uid)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new ApiError("NOT_FOUND", "unknown email"); // 404 not 403 (IDOR)
    return json(row);
  });
}
