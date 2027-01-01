import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { rules } from "@/lib/db/schema";
import { handle, json } from "@/lib/http";
import { parseRuleConfig, ruleBodySchema } from "@/lib/pipeline/rules";

export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const rows = await getDb().select().from(rules).where(eq(rules.userId, claims.uid));
    const items = rows.map((row) => ({
      id: row.id,
      type: row.type,
      config: parseRuleConfig(row.type, JSON.parse(row.configJson)),
      createdAt: row.createdAt,
    }));
    return json({ items });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const body = ruleBodySchema.parse(await request.json());
    const { type, ...config } = body;
    const rows = await getDb()
      .insert(rules)
      .values({
        id: crypto.randomUUID(),
        userId: claims.uid,
        type,
        configJson: JSON.stringify(config),
        createdAt: Date.now(),
      })
      .returning();
    const row = rows[0]!;
    return json({ id: row.id, type: row.type, config, createdAt: row.createdAt }, 201);
  });
}
