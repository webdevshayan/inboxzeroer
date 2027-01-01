import { requireSession } from "@/lib/auth/route-auth";
import { listDrafts, statusFilterSchema } from "@/lib/drafts/service";
import { handle, json } from "@/lib/http";

export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const raw = new URL(request.url).searchParams.get("status");
    const status = raw ? statusFilterSchema.parse(raw) : undefined;
    return json({ items: await listDrafts(claims.uid, status) });
  });
}
