import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as runDigest } from "@/app/api/digest/run/route";
import { POST as syncRoute } from "@/app/api/accounts/[id]/sync/route";
import { seedUser } from "@/lib/auth/users";
import { getDb } from "@/lib/db/client";
import { accounts } from "@/lib/db/schema";
import { resetRateLimits } from "@/lib/ratelimit";
import {
  api,
  ensureMigrated,
  mintSession,
  seedUserRow,
  setupTestEnv,
  TEST_PASSWORD,
  TEST_USERNAME,
} from "../helpers";

// Gate: ratelimit — per-user fixed windows on sync (6/h) and digest run (4/h).
setupTestEnv("ratelimit");

vi.mock("@/lib/pipeline/wiring", async () => {
  const { ImapUnreachableError } = await import("@/lib/imap/client");
  return {
    checkImap: vi.fn(async () => {}),
    imapFactory: vi.fn(),
    defaultSyncDeps: vi.fn(() => ({
      imapFactory: () => ({
        async connect() {
          throw new ImapUnreachableError();
        },
        async examineInbox() {},
        async searchUnseenSince() {
          return [];
        },
        async fetchMeta() {
          return [];
        },
        async fetchTextChunk() {
          return "";
        },
        async logout() {},
      }),
      classify: async () => ({ label: "other", confidence: 0 }),
      draft: async () => ({ body: "x" }),
    })),
  };
});

let session = "";
let accountId = "";

beforeAll(async () => {
  await ensureMigrated();
  const uid = await seedUser(getDb(), TEST_USERNAME, TEST_PASSWORD);
  session = await mintSession(uid);
  const accId = crypto.randomUUID();
  const { sealSecret } = await import("@/lib/crypto/sealed");
  const { accountAad } = await import("@/lib/crypto/sealed");
  const { getEnv } = await import("@/lib/env");
  await getDb().insert(accounts).values({
    id: accId,
    userId: uid,
    imapHost: "127.0.0.1", // real imapflow connect -> immediate refusal -> 502
    imapPort: 1,
    imapUser: "me@test",
    passwordEncrypted: sealSecret(getEnv().ENCRYPTION_KEY_BYTES, "real-password", accountAad(accId, "me@test")),
    createdAt: Date.now(),
  });
  accountId = accId;
});

beforeEach(() => resetRateLimits());

describe("sync rate limit (6/hour/user)", () => {
  it("consumes budget per user regardless of outcome; 7th is 429", async () => {
    // Unknown account id: 404 — but the limiter (keyed sync:<uid>, checked
    // before any account work) still consumes the per-user budget each call.
    for (let i = 0; i < 6; i += 1) {
      const res = await syncRoute(api("POST", `/api/accounts/no-such-account/sync`, { cookie: session }), { params: Promise.resolve({ id: "no-such-account" }) });
      expect(res.status).toBe(404);
    }
    const seventh = await syncRoute(api("POST", `/api/accounts/no-such-account/sync`, { cookie: session }), { params: Promise.resolve({ id: "no-such-account" }) });
    expect(seventh.status).toBe(429);
    expect(seventh.headers.get("retry-after")).toBeTruthy();
    expect(((await seventh.json()) as { code: string }).code).toBe("RATE_LIMITED");
  });
});

describe("digest run rate limit (4/hour/user)", () => {
  it("allows four runs and returns 429 on the fifth", async () => {
    for (let i = 0; i < 4; i += 1) {
      const res = await runDigest(api("POST", "/api/digest/run", { cookie: session }));
      expect(res.status).toBe(200);
    }
    const fifth = await runDigest(api("POST", "/api/digest/run", { cookie: session }));
    expect(fifth.status).toBe(429);
    expect(((await fifth.json()) as { code: string }).code).toBe("RATE_LIMITED");
  });
});

describe("login rate limit (10/min/IP) is IP-scoped", () => {
  it("a different IP still gets its own budget", async () => {
    const { POST: loginRoute } = await import("@/app/api/auth/login/route");
    for (let i = 0; i < 10; i += 1) {
      await loginRoute(api("POST", "/api/auth/login", {
        body: { username: TEST_USERNAME, password: "nope-wrong" },
        ip: "7.7.7.7",
      }));
    }
    const blocked = await loginRoute(api("POST", "/api/auth/login", {
      body: { username: TEST_USERNAME, password: TEST_PASSWORD },
      ip: "7.7.7.7",
    }));
    expect(blocked.status).toBe(429);
    const other = await loginRoute(api("POST", "/api/auth/login", {
      body: { username: TEST_USERNAME, password: "nope-wrong" },
      ip: "8.8.8.8",
    }));
    expect(other.status).toBe(401);
  });

  it("limits are keyed independently of user rows", async () => {
    const otherUid = await seedUserRow("other-ratelimit-user", TEST_PASSWORD);
    const otherSession = await mintSession(otherUid);
    const res = await runDigest(api("POST", "/api/digest/run", { cookie: otherSession }));
    expect(res.status).toBe(200); // separate bucket from the primary user
  });
});
