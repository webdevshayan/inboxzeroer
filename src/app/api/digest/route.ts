import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { handle, json } from "@/lib/http";
import { computeDigest } from "@/lib/pipeline/digest";

// Computed on demand — no digest table (schema fixed by spec).
export async function GET(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    return json(await computeDigest(getDb(), claims.uid));
  });
}
