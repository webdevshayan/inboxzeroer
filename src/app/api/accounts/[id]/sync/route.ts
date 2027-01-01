import { requireSession } from "@/lib/auth/route-auth";
import { decryptPassword, findAccount } from "@/lib/accounts/service";
import { getDb } from "@/lib/db/client";
import { ApiError, handle, json } from "@/lib/http";
import { defaultSyncDeps } from "@/lib/pipeline/wiring";
import { runSync } from "@/lib/pipeline/sync";
import { rateLimit } from "@/lib/ratelimit";

const SYNC_LIMIT = 6; // per contracts/api.md: 6/hour per user
const SYNC_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const claims = await requireSession(request);
    const verdict = rateLimit(`sync:${claims.uid}`, SYNC_LIMIT, SYNC_WINDOW_MS);
    if (!verdict.ok) {
      throw new ApiError("RATE_LIMITED", "sync limit reached", verdict.retryAfterSec);
    }
    const { id } = await ctx.params;
    const db = getDb();
    const row = await findAccount(db, claims.uid, id);
    if (!row) throw new ApiError("NOT_FOUND", "unknown account");
    const imapAccount = { id: row.id, ...decryptPassword(row) };
    const result = await runSync(db, claims.uid, imapAccount, defaultSyncDeps());
    return json(result);
  });
}
