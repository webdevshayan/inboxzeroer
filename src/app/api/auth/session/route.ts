import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { ApiError, handle, json } from "@/lib/http";

export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const rows = await getDb().select().from(users).where(eq(users.id, claims.uid)).limit(1);
    const row = rows[0];
    if (!row) throw new ApiError("AUTH_REQUIRED", "authentication required");
    return json({ username: row.username, expiresAt: claims.exp });
  });
}
