// In-memory fixed-window rate limiter. Per-instance on serverless Vercel —
// best-effort ceilings, not global guarantees (contracts/api.md, honest limitation).

interface Bucket {
  count: number;
  windowStart: number;
  windowMs: number;
}

const buckets = new Map<string, Bucket>();

// Once this many buckets exist, expired entries are pruned on the next write.
// Buckets are keyed by client-controlled values (IP, user id) so the map would
// otherwise grow without bound for the lifetime of the instance.
export const RATE_LIMIT_MAX_BUCKETS = 10_000;

/** Drops expired buckets, then hard-caps the map by dropping oldest entries. */
function prune(now: number): void {
  for (const [key, bucket] of buckets) {
    if (now - bucket.windowStart >= bucket.windowMs) buckets.delete(key);
  }
  const excess = buckets.size - RATE_LIMIT_MAX_BUCKETS;
  if (excess > 0) {
    let dropped = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key); // insertion order ≈ oldest first
      dropped += 1;
      if (dropped >= excess) break;
    }
  }
}

export interface RateVerdict {
  ok: boolean;
  retryAfterSec: number;
}

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateVerdict {
  const existing = buckets.get(key);
  if (buckets.size > RATE_LIMIT_MAX_BUCKETS) prune(now);
  if (!existing || now - existing.windowStart >= windowMs) {
    buckets.set(key, { count: 1, windowStart: now, windowMs });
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

/** Test-only: current bucket population (prune assertions). */
export function bucketCount(): number {
  return buckets.size;
}

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}
