import { eq } from "drizzle-orm";
import { z } from "zod";
import { verifyLogin } from "@/lib/auth/users";
import { ensureOperatorSeeded } from "@/lib/boot";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { ApiError, handle, json } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { sessionCookie, signSession } from "@/lib/session";

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const LOGIN_LIMIT = 10; // per contracts/api.md: 10/min per IP
const LOGIN_WINDOW_MS = 60_000;

export async function POST(request: Request) {
  return handle(async () => {
    const verdict = rateLimit(`login:${clientIp(request)}`, LOGIN_LIMIT, LOGIN_WINDOW_MS);
    if (!verdict.ok) {
      throw new ApiError("RATE_LIMITED", "too many login attempts", verdict.retryAfterSec);
    }
    const body = loginSchema.parse(await request.json());
    await ensureOperatorSeeded();
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.username, body.username)).limit(1);
    // Unknown username and wrong password: byte-identical envelope, no enumeration.
    if (!verifyLogin(rows[0]?.passwordHash, body.password)) {
      throw new ApiError("AUTH_INVALID", "invalid credentials");
    }
    const token = await signSession(rows[0]!.id, getEnv().SESSION_SECRET);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(token) });
  });
}
