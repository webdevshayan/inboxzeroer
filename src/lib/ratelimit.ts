// In-memory fixed-window rate limiter. Per-instance on serverless Vercel —
// best-effort ceilings, not global guarantees (contracts/api.md, honest limitation).

interface Bucket {
  count: number;
  windowStart: number;
}

const buckets = new Map<string, Bucket>();

export interface RateVerdict {
  ok: boolean;
  retryAfterSec: number;
}

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateVerdict {
  const existing = buckets.get(key);
  if (!existing || now - existing.windowStart >= windowMs) {
    buckets.set(key, { count: 1, windowStart: now });
    return { ok: true, retryAfterSec: 0 };
  }
  existing.count += 1;
  if (existing.count <= limit) return { ok: true, retryAfterSec: 0 };
  const retryAfterSec = Math.max(1, Math.ceil((existing.windowStart + windowMs - now) / 1000));
  return { ok: false, retryAfterSec };
}

/** Test-only: clear all buckets. */
export function resetRateLimits(): void {
  buckets.clear();
}

/** True if one more unit would exceed the limit, without consuming a slot. */
export function rateLimitProbe(key: string, limit: number, windowMs: number, now = Date.now()): RateVerdict {
  const existing = buckets.get(key);
  if (!existing || now - existing.windowStart >= windowMs) {
    return { ok: true, retryAfterSec: 0 };
  }
  if (existing.count + 1 <= limit) return { ok: true, retryAfterSec: 0 };
  const retryAfterSec = Math.max(1, Math.ceil((existing.windowStart + windowMs - now) / 1000));
  return { ok: false, retryAfterSec };
}

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}
