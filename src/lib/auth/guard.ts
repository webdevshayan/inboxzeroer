// Path classification for the /api/* middleware. Health lives outside /api.
// Exemptions per contracts/api.md: POST /api/auth/login, POST /api/cron/digest.

const PUBLIC_EXACT = new Set(["/api/auth/login", "/api/cron/digest"]);

export function requiresSession(pathname: string): boolean {
  if (!pathname.startsWith("/api/")) return false;
  return !PUBLIC_EXACT.has(pathname);
}

export function unauthorizedEnvelope(): Response {
  return new Response(
    JSON.stringify({ error: "authentication required", code: "AUTH_REQUIRED" }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}
