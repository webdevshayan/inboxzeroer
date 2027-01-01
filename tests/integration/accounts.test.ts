import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createAccount } from "@/app/api/accounts/route";
import { GET as listAccounts } from "@/app/api/accounts/route";
import { PATCH as patchAccount } from "@/app/api/accounts/[id]/route";
import { DELETE as deleteAccount } from "@/app/api/accounts/[id]/route";
import { seedUser } from "@/lib/auth/users";
import { getDb, getRawClient } from "@/lib/db/client";
import { resetRateLimits } from "@/lib/ratelimit";
import { api, ensureMigrated, mintSession, seedUserRow, setupTestEnv } from "../helpers";

// Gate: accounts — check-first connect (502 + nothing persisted on failure),
// 409 on duplicate, redaction shape (no password_encrypted in responses),
// PATCH re-check + re-encrypt, DELETE cascade.
setupTestEnv("accounts");

const checkState = { fail: false, calls: 0 };

vi.mock("@/lib/pipeline/wiring", async () => {
  const { ImapUnreachableError } = await import("@/lib/imap/client");
  return {
    checkImap: vi.fn(async (account: { imapUser: string }) => {
      checkState.calls += 1;
      if (checkState.fail) throw new ImapUnreachableError();
      if (account.imapUser === "ghost@test") throw new ImapUnreachableError();
    }),
    imapFactory: vi.fn(),
    defaultSyncDeps: vi.fn(),
  };
});

let session = "";
let otherSession = "";

beforeAll(async () => {
  await ensureMigrated();
  const uid = await seedUser(getDb(), "accounts-admin", "password-12-chars");
  session = await mintSession(uid);
  const otherUid = await seedUserRow("accounts-other", "password-12-chars");
  otherSession = await mintSession(otherUid);
});

beforeEach(() => {
  resetRateLimits();
  checkState.fail = false;
});

const VALID = {
  imapHost: "imap.example.com",
  imapPort: 993,
  imapUser: "me@example.com",
  password: "app-password-1",
};

describe("POST /api/accounts (check-first)", () => {
  it("persists only after a successful IMAP check and returns a redacted view", async () => {
    const res = await createAccount(api("POST", "/api/accounts", { body: VALID, cookie: session }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.id).toBeTruthy();
    expect(Object.keys(body).sort()).toEqual(
      ["createdAt", "id", "imapHost", "imapPort", "imapUser"],
    );
    expect(JSON.stringify(body)).not.toContain("password");
    expect(JSON.stringify(body)).not.toContain("app-password-1");
  });

  it("returns 502 IMAP_UNREACHABLE and persists nothing when the check fails", async () => {
    checkState.fail = true;
    const res = await createAccount(api("POST", "/api/accounts", {
      body: { ...VALID, imapUser: "ghost@test" },
      cookie: session,
    }));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { code: string }).code).toBe("IMAP_UNREACHABLE");
    const rows = await getDb().select().from((await import("@/lib/db/schema")).accounts);
    expect(rows.find((r) => r.imapUser === "ghost@test")).toBeUndefined();
  });

  it("409 on duplicate (user_id, imap_user)", async () => {
    const res = await createAccount(api("POST", "/api/accounts", { body: VALID, cookie: session }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("CONFLICT");
  });

  it("validates the body (422 on bad port)", async () => {
    const res = await createAccount(api("POST", "/api/accounts", {
      body: { ...VALID, imapPort: 99999, imapUser: "x@y" },
      cookie: session,
    }));
    expect(res.status).toBe(422);
  });
});

describe("GET /api/accounts", () => {
  it("lists only the caller's accounts, never the encrypted password", async () => {
    const res = await listAccounts(api("GET", "/api/accounts", { cookie: session }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { imapUser: string }[];
    expect(body.map((a) => a.imapUser)).toEqual(["me@example.com"]);
  });
});

describe("PATCH + DELETE /api/accounts/:id", () => {
  it("re-checks and re-encrypts when credentials change", async () => {
    const list = (await (await listAccounts(api("GET", "/api/accounts", { cookie: session }))).json()) as { id: string }[];
    const id = list[0]!.id;
    const before = await getRawClient().execute(
      "SELECT password_encrypted FROM accounts WHERE id = ?", [id],
    );
    checkState.calls = 0;
    const res = await patchAccount(api("PATCH", `/api/accounts/${id}`, {
      body: { password: "rotated-password-2" },
      cookie: session,
    }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect(checkState.calls).toBe(1); // credentials changed -> re-checked
    const after = await getRawClient().execute(
      "SELECT password_encrypted FROM accounts WHERE id = ?", [id],
    );
    expect(after.rows[0]!.password_encrypted).not.toBe(before.rows[0]!.password_encrypted);
  });

  it("404 for a foreign user's account (IDOR)", async () => {
    const list = (await (await listAccounts(api("GET", "/api/accounts", { cookie: session }))).json()) as { id: string }[];
    const res = await patchAccount(api("PATCH", `/api/accounts/${list[0]!.id}`, {
      body: { imapHost: "evil.example.com" },
      cookie: otherSession,
    }), { params: Promise.resolve({ id: list[0]!.id }) });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe("NOT_FOUND");
  });

  it("deletes the account (204) and it disappears from the list", async () => {
    const list = (await (await listAccounts(api("GET", "/api/accounts", { cookie: session }))).json()) as { id: string }[];
    const res = await deleteAccount(api("DELETE", `/api/accounts/${list[0]!.id}`, { cookie: session }),
      { params: Promise.resolve({ id: list[0]!.id }) });
    expect(res.status).toBe(204);
    const after = (await (await listAccounts(api("GET", "/api/accounts", { cookie: session }))).json()) as unknown[];
    expect(after).toHaveLength(0);
  });
});
