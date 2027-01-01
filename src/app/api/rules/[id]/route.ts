import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { rules } from "@/lib/db/schema";
import { ApiError, handle, json } from "@/lib/http";
import { parseRuleConfig } from "@/lib/pipeline/rules";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  type: z.string().optional(),
  config: z.unknown().optional(),
});

export async function PATCH(request: Request, ctx: Ctx) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    const db = getDb();
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.id, id), eq(rules.userId, claims.uid)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new ApiError("NOT_FOUND", "unknown rule");
    const body = patchSchema.parse(await request.json());
    // type + config re-validated as a PAIR (contracts/api.md)
    const mergedType = body.type ?? row.type;
    const mergedConfig = body.config ?? JSON.parse(row.configJson);
    const validated = parseRuleConfig(mergedType, mergedConfig);
    const { type, ...config } = validated;
    await db.update(rules).set({ type, configJson: JSON.stringify(config) }).where(eq(rules.id, id));
    return json({ id, type, config, createdAt: row.createdAt });
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    const db = getDb();
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.id, id), eq(rules.userId, claims.uid)))
      .limit(1);
    if (!rows[0]) throw new ApiError("NOT_FOUND", "unknown rule");
    await db.delete(rules).where(eq(rules.id, id));
    return new Response(null, { status: 204 });
  });
}
