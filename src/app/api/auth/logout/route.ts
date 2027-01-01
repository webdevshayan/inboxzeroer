import { handle, json } from "@/lib/http";
import { clearedSessionCookie } from "@/lib/session";

export async function POST() {
  return handle(async () => json({ ok: true }, 200, { "set-cookie": clearedSessionCookie() }));
}
