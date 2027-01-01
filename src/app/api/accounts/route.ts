import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/route-auth";
import { accountInputSchema, createAccount, toView } from "@/lib/accounts/service";
import { getDb } from "@/lib/db/client";
import { accounts } from "@/lib/db/schema";
import { handle, json } from "@/lib/http";
import { checkImap } from "@/lib/pipeline/wiring";

export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const rows = await getDb()
      .select()
      .from(accounts)
      .where(eq(accounts.userId, claims.uid));
    // Views never carry passwordEncrypted (redaction shape gate).
    return json(rows.map(toView));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const input = accountInputSchema.parse(await request.json());
    const view = await createAccount(getDb(), claims.uid, input, checkImap);
    return json(view, 201);
  });
}
