import { json } from "@/lib/http";

// Liveness only: no auth, no DB, no env values, no secrets (contracts/api.md).
const APP_VERSION = "0.1.0";

export async function GET() {
  return json({ ok: true, version: APP_VERSION });
}
