import { eq } from "drizzle-orm";
import { requireCron } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { ApiError, handle, json } from "@/lib/http";
import { computeDigest, deliverDigest } from "@/lib/pipeline/digest";
import { ensureOperatorSeeded } from "@/lib/boot";

// Vercel cron target (daily, vercel.json). Gated by CRON_SECRET bearer only —
// no session; wrong or missing bearer -> 401 AUTH_REQUIRED (contracts/api.md).
export async function POST(request: Request) {
  return handle(async () => {
    requireCron(request);
    await ensureOperatorSeeded();
    const db = getDb();
    const username = getEnv().AUTH_USERNAME;
    const rows = await db.select().from(users).where(eq(users.username, username)).limit(1);
    const row = rows[0];
    if (!row) throw new ApiError("INTERNAL", "operator account missing");
    const payload = await computeDigest(db, row.id);
    const delivered = await deliverDigest(payload);
    return json({ delivered });
  });
}
