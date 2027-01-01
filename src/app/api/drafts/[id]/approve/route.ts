import { requireSession } from "@/lib/auth/route-auth";
import { transitionDraft } from "@/lib/drafts/service";
import { handle, json } from "@/lib/http";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const claims = await requireSession(request);
    const { id } = await ctx.params;
    return json(await transitionDraft(claims.uid, id, "approved"));
  });
}
