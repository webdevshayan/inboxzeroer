import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as sessionRoute } from "@/app/api/auth/session/route";
import { requiresSession, unauthorizedEnvelope } from "@/lib/auth/guard";
import { seedUser } from "@/lib/auth/users";
import { verifyPassword } from "@/lib/auth/users";
import { resetRateLimits } from "@/lib/ratelimit";
import {
  api,
  cookieFrom,
  ensureMigrated,
  loginSession,
  setupTestEnv,
  TEST_PASSWORD,
  TEST_USERNAME,
} from "../helpers";

// Gate: auth — single-user login, byte-identical 401 (no enumeration), cookie
// flags, logout, middleware path classification.
setupTestEnv("auth");

beforeAll(async () => {
  await ensureMigrated();
  await seedUser((await import("@/lib/db/client")).getDb(), TEST_USERNAME, TEST_PASSWORD);
});

beforeEach(() => resetRateLimits());

describe("POST /api/auth/login", () => {
  it("sets an iz_session cookie with the required flags", async () => {
    const res = await login(api("POST", "/api/auth/login", {
      body: { username: TEST_USERNAME, password: TEST_PASSWORD },
      ip: "1.1.1.1",
    }));
    expect(res.status).toBe(200);
    const header = res.headers.get("set-cookie")!;
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    const cookie = cookieFrom(res);
    expect(cookie.startsWith("iz_session=ey")).toBe(true);
  });

  it("unknown username and wrong password return byte-identical envelopes", async () => {
    const unknown = await login(api("POST", "/api/auth/login", {
      body: { username: "no-such-user", password: TEST_PASSWORD },
      ip: "2.2.2.2",
    }));
    const wrong = await login(api("POST", "/api/auth/login", {
      body: { username: TEST_USERNAME, password: "definitely-wrong-pass" },
      ip: "2.2.2.3",
    }));
    expect(unknown.status).toBe(401);
    expect(await unknown.text()).toBe(await wrong.clone().text());
    const body = (await wrong.json()) as { error: string; code: string };
    expect(body.error).toBe("invalid credentials");
    expect(body.code).toBe("AUTH_INVALID");
  });

  it("rejects malformed bodies with 422", async () => {
    const res = await login(api("POST", "/api/auth/login", {
      body: { username: "" },
      ip: "2.3.3.3",
    }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe("VALIDATION_FAILED");
  });

  it("11th login within a minute from one IP is 429 with Retry-After", async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await login(api("POST", "/api/auth/login", {
        body: { username: TEST_USERNAME, password: "wrong-password-x" },
        ip: "3.3.3.3",
      }));
      expect(res.status).toBe(401);
    }
    const eleventh = await login(api("POST", "/api/auth/login", {
      body: { username: TEST_USERNAME, password: TEST_PASSWORD },
      ip: "3.3.3.3",
    }));
    expect(eleventh.status).toBe(429);
    expect(eleventh.headers.get("retry-after")).toBeTruthy();
    expect(((await eleventh.json()) as { code: string }).code).toBe("RATE_LIMITED");
  });
});

describe("session routes", () => {
  it("GET /api/auth/session returns username and expiry", async () => {
    const cookie = await loginSession(TEST_USERNAME, TEST_PASSWORD);
    const res = await sessionRoute(api("GET", "/api/auth/session", { cookie }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { username: string; expiresAt: number };
    expect(body.username).toBe(TEST_USERNAME);
    expect(body.expiresAt).toBeGreaterThan(Date.now());
  });

  it("session without a cookie is 401 AUTH_REQUIRED", async () => {
    const res = await sessionRoute(api("GET", "/api/auth/session"));
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe("AUTH_REQUIRED");
  });

  it("logout clears the cookie", async () => {
    const cookie = await loginSession(TEST_USERNAME, TEST_PASSWORD, "4.4.4.4");
    const res = await logout();
    expect(res.status).toBe(200);
    const header = res.headers.get("set-cookie")!;
    expect(header).toContain("Max-Age=0");
    void cookie;
  });
});

describe("middleware path classification", () => {
  it("exempts login and cron, protects the rest of /api/*", () => {
    expect(requiresSession("/api/auth/login")).toBe(false);
    expect(requiresSession("/api/cron/digest")).toBe(false);
    expect(requiresSession("/api/emails")).toBe(true);
    expect(requiresSession("/api/accounts/abc/sync")).toBe(true);
    expect(requiresSession("/health")).toBe(false);
    expect(requiresSession("/dashboard")).toBe(false);
    const res = unauthorizedEnvelope();
    expect(res.status).toBe(401);
  });
});

describe("boot-time user seeding", () => {
  it("rehashes when the env password changed and accepts the new password", async () => {
    const { getDb } = await import("@/lib/db/client");
    const db = getDb();
    await seedUser(db, "rotating-user", "old-password-12");
    await seedUser(db, "rotating-user", "new-password-34");
    const cookie = await loginSession("rotating-user", "new-password-34", "5.5.5.5");
    expect(cookie).toContain("iz_session=");
    const old = await login(api("POST", "/api/auth/login", {
      body: { username: "rotating-user", password: "old-password-12" },
      ip: "5.5.5.6",
    }));
    expect(old.status).toBe(401);
  });

  it("stores scrypt hashes, never plaintext", async () => {
    const { getDb } = await import("@/lib/db/client");
    const { users } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const rows = await getDb().select().from(users).where(eq(users.username, TEST_USERNAME));
    const stored = rows[0]!.passwordHash;
    expect(stored.startsWith("scrypt:")).toBe(true);
    expect(stored).not.toContain(TEST_PASSWORD);
    expect(verifyPassword(stored, TEST_PASSWORD)).toBe(true);
  });
});
