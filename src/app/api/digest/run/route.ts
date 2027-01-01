import { requireSession } from "@/lib/auth/route-auth";
import { getDb } from "@/lib/db/client";
import { ApiError, handle, json } from "@/lib/http";
import { computeDigest, deliverDigest } from "@/lib/pipeline/digest";
import { rateLimit } from "@/lib/ratelimit";

const RUN_LIMIT = 4; // per contracts/api.md: 4/hour per user
const RUN_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  return handle(async () => {
    const claims = await requireSession(request);
    const verdict = rateLimit(`digest-run:${claims.uid}`, RUN_LIMIT, RUN_WINDOW_MS);
    if (!verdict.ok) {
      throw new ApiError("RATE_LIMITED", "digest run limit reached", verdict.retryAfterSec);
    }
    const payload = await computeDigest(getDb(), claims.uid);
    const delivered = await deliverDigest(payload);
    return json({ delivered });
  });
}
