import { requireSession } from "@/lib/auth/route-auth";
import { getDraft } from "@/lib/drafts/service";
import { handle, json } from "@/lib/http";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    return json(await getDraft(claims.uid, id));
  });
}
