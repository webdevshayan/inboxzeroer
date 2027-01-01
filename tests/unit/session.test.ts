import { describe, expect, it } from "vitest";
import {
  clearedSessionCookie,
  readSessionCookie,
  sessionCookie,
  signSession,
  verifySession,
} from "@/lib/session";

const SECRET = "unit-test-session-secret-0123456789abcdef0123456789";

describe("session tokens", () => {
  it("round-trips sign -> verify", async () => {
    const token = await signSession("user-1", SECRET);
    const claims = await verifySession(token, SECRET);
    expect(claims?.uid).toBe("user-1");
    expect(claims!.exp - claims!.iat).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("rejects a tampered signature", async () => {
    const token = await signSession("user-1", SECRET);
    const [payload] = token.split(".");
    expect(await verifySession(`${payload}.deadbeef`, SECRET)).toBeNull();
  });

  it("rejects a token signed with a different secret", async () => {
    const token = await signSession("user-1", SECRET);
    expect(await verifySession(token, "another-secret-0123456789abcdef0123456789")).toBeNull();
  });

  it("rejects an expired token", async () => {
    const past = Date.now() - 8 * 24 * 60 * 60 * 1000;
    const token = await signSession("user-1", SECRET, past);
    expect(await verifySession(token, SECRET)).toBeNull();
  });

  it("rejects malformed tokens", async () => {
    expect(await verifySession("garbage", SECRET)).toBeNull();
    expect(await verifySession("a.b", SECRET)).toBeNull();
  });

  it("session cookie carries the required flags", () => {
    const cookie = sessionCookie("tok");
    expect(cookie.startsWith("iz_session=tok;")).toBe(true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Max-Age=604800"); // 7 days
  });

  it("cleared cookie zeroes the max age", () => {
    const cookie = clearedSessionCookie();
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
  });

  it("reads the iz_session value out of a cookie header", () => {
    expect(readSessionCookie("other=x; iz_session=tok.value; more=y")).toBe("tok.value");
    expect(readSessionCookie(null)).toBeNull();
    expect(readSessionCookie("other=x")).toBeNull();
  });
});
