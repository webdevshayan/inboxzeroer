import { timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";
import { ApiError } from "@/lib/http";
import { sessionFromRequest, type SessionClaims } from "@/lib/session";

/** Session gate for every protected route handler (middleware backs this up). */
export async function requireSession(request: Request): Promise<SessionClaims> {
  const claims = await sessionFromRequest(request, getEnv().SESSION_SECRET);
  if (!claims) throw new ApiError("AUTH_REQUIRED", "authentication required");
  return claims;
}

/** Bearer gate for POST /api/cron/digest — constant-time compare. */
export function requireCron(request: Request): void {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expected = getEnv().CRON_SECRET;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (!ok) throw new ApiError("AUTH_REQUIRED", "authentication required");
}
