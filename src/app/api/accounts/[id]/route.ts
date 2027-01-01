import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/route-auth";
import {
  accountInputSchema,
  findAccount,
  toView,
  updateAccount,
} from "@/lib/accounts/service";
import { getDb } from "@/lib/db/client";
import { accounts } from "@/lib/db/schema";
import { ApiError, handle, json } from "@/lib/http";
import { checkImap } from "@/lib/pipeline/wiring";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    const patch = accountInputSchema.partial().parse(await request.json());
    const view = await updateAccount(getDb(), claims.uid, id, patch, checkImap);
    return json(view);
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    const db = getDb();
    const row = await findAccount(db, claims.uid, id);
    if (!row) throw new ApiError("NOT_FOUND", "unknown account");
    await db.delete(accounts).where(eq(accounts.id, id)); // cascades emails + drafts
    return new Response(null, { status: 204 });
  });
}
