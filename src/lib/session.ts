// HMAC-SHA256-signed session tokens via WebCrypto (works in node + edge).
// Token = base64url(JSON {uid, iat, exp}) + "." + base64url(signature).

const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days per contracts/api.md
export const SESSION_COOKIE = "iz_session";
const encoder = new TextEncoder();

export interface SessionClaims {
  uid: string;
  iat: number;
  exp: number;
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (const byte of view) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

let keyCache: { secret: string; key: CryptoKey } | null = null;

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (keyCache?.secret === secret) return keyCache.key;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  keyCache = { secret, key };
  return key;
}

export async function signSession(uid: string, secret: string, now = Date.now()): Promise<string> {
  const claims: SessionClaims = { uid, iat: now, exp: now + TTL_MS };
  const payload = b64url(encoder.encode(JSON.stringify(claims)));
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

export async function verifySession(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<SessionClaims | null> {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  try {
    const key = await hmacKey(secret);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      fromB64url(sig),
      encoder.encode(payload),
    );
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as SessionClaims;
    if (typeof claims.uid !== "string" || typeof claims.exp !== "number") return null;
    if (claims.exp <= now) return null;
    return claims;
  } catch {
    return null;
  }
}

export function sessionCookie(token: string): string {
  // HttpOnly/Secure/SameSite=Lax/Path=/ per contracts/api.md.
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${TTL_MS / 1000}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function readSessionCookie(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return null;
}

export async function sessionFromRequest(request: Request, secret: string): Promise<SessionClaims | null> {
  const token = readSessionCookie(request.headers.get("cookie"));
  if (!token) return null;
  return verifySession(token, secret);
}
