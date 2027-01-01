import { beforeAll, describe, expect, it } from "vitest";
import { POST as approve } from "@/app/api/drafts/[id]/approve/route";
import { POST as reject } from "@/app/api/drafts/[id]/reject/route";
import { GET as listDrafts } from "@/app/api/drafts/route";
import { POST as createRule } from "@/app/api/rules/route";
import { PATCH as patchRule } from "@/app/api/rules/[id]/route";
import { POST as createAccount } from "@/app/api/accounts/route";
import { seedUser } from "@/lib/auth/users";
import { getDb } from "@/lib/db/client";
import { drafts, emails } from "@/lib/db/schema";
import { api, ensureMigrated, mintSession, setupTestEnv } from "../helpers";

// Gate: drafts + rules CRUD — transitions pending->approved|rejected only
// (else 409), every draft created pending, rules union validated (422).
setupTestEnv("drafts");

let session = "";
let pendingId = "";
let secondPendingId = "";

async function seedDraftWithAccount(): Promise<string> {
  const db = getDb();
  const accountId = crypto.randomUUID();
  const { accounts } = await import("@/lib/db/schema");
  const uidRow = await db.select().from(accounts).limit(1);
  void uidRow;
  return accountId;
}

beforeAll(async () => {
  await ensureMigrated();
  const uid = await seedUser(getDb(), "drafts-admin", "password-12-chars");
  session = await mintSession(uid);
  const db = getDb();
  const accountId = crypto.randomUUID();
  const emailOne = crypto.randomUUID();
  const emailTwo = crypto.randomUUID();
  const { accounts } = await import("@/lib/db/schema");
  await db.insert(accounts).values({
    id: accountId, userId: uid, imapHost: "h", imapPort: 993, imapUser: "d@x", passwordEncrypted: "v1:a:b:c", createdAt: 1,
  });
  await db.insert(emails).values([
    { id: emailOne, accountId, uid: 1, sender: "one@x", subject: "first", snippet: "s1", receivedAt: 1 },
    { id: emailTwo, accountId, uid: 2, sender: "two@x", subject: "second", snippet: "s2", receivedAt: 2 },
  ]);
  pendingId = crypto.randomUUID();
  secondPendingId = crypto.randomUUID();
  await db.insert(drafts).values([
    { id: pendingId, emailId: emailOne, body: "first body", status: "pending", createdAt: 1, updatedAt: 1 },
    { id: secondPendingId, emailId: emailTwo, body: "second body", status: "pending", createdAt: 2, updatedAt: 2 },
  ]);
  await db.update(emails).set({ draftId: pendingId }).where((await import("drizzle-orm")).eq(emails.id, emailOne));
  void seedDraftWithAccount;
});

describe("draft transitions", () => {
  it("approve: pending -> approved succeeds and reports the status", async () => {
    const res = await approve(api("POST", `/api/drafts/${pendingId}/approve`, { cookie: session }),
      { params: Promise.resolve({ id: pendingId }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("approved");
  });

  it("approved -> anything is 409 CONFLICT", async () => {
    const again = await approve(api("POST", `/api/drafts/${pendingId}/approve`, { cookie: session }),
      { params: Promise.resolve({ id: pendingId }) });
    expect(again.status).toBe(409);
    const rejectApproved = await reject(api("POST", `/api/drafts/${pendingId}/reject`, { cookie: session }),
      { params: Promise.resolve({ id: pendingId }) });
    expect(rejectApproved.status).toBe(409);
    expect(((await rejectApproved.json()) as { code: string }).code).toBe("CONFLICT");
  });

  it("reject: pending -> rejected succeeds; rejected -> anything is 409", async () => {
    const res = await reject(api("POST", `/api/drafts/${secondPendingId}/reject`, { cookie: session }),
      { params: Promise.resolve({ id: secondPendingId }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("rejected");
    const again = await reject(api("POST", `/api/drafts/${secondPendingId}/reject`, { cookie: session }),
      { params: Promise.resolve({ id: secondPendingId }) });
    expect(again.status).toBe(409);
  });

  it("GET /api/drafts joins sender/subject and filters by status", async () => {
    const res = await listDrafts(api("GET", "/api/drafts?status=approved", { cookie: session }));
    const body = (await res.json()) as { items: { sender: string; subject: string }[] };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.sender).toBe("one@x");
    expect(body.items[0]!.subject).toBe("first");
  });
});

describe("rules CRUD", () => {
  let createdId = "";

  it("POST /api/rules validates the discriminated union (201)", async () => {
    const res = await createRule(api("POST", "/api/rules", {
      body: { type: "label", config: { name: "finance" } },
      cookie: session,
    }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; type: string };
    createdId = body.id;
    expect(body.type).toBe("label");
  });

  it("invalid configs are 422", async () => {
    const badName = await createRule(api("POST", "/api/rules", {
      body: { type: "label", config: { name: "" } },
      cookie: session,
    }));
    expect(badName.status).toBe(422);
    const badType = await createRule(api("POST", "/api/rules", {
      body: { type: "banana", config: {} },
      cookie: session,
    }));
    expect(badType.status).toBe(422);
    const badVip = await createRule(api("POST", "/api/rules", {
      body: { type: "vip_sender", config: { address: "not-an-email" } },
      cookie: session,
    }));
    expect(badVip.status).toBe(422);
  });

  it("PATCH re-validates type+config as a pair", async () => {
    const badPair = await patchRule(api("PATCH", `/api/rules/${createdId}`, {
      body: { type: "vip_sender", config: { name: "wrong-shape" } },
      cookie: session,
    }), { params: Promise.resolve({ id: createdId }) });
    expect(badPair.status).toBe(422); // vip_sender + {name} is an invalid pair
    const wrongShape = await patchRule(api("PATCH", `/api/rules/${createdId}`, {
      body: { config: { pattern: "newsletter" } },
      cookie: session,
    }), { params: Promise.resolve({ id: createdId }) });
    expect(wrongShape.status).toBe(422); // label rule cannot take {pattern}
    const ok = await patchRule(api("PATCH", `/api/rules/${createdId}`, {
      body: { config: { name: "finance-updated" } },
      cookie: session,
    }), { params: Promise.resolve({ id: createdId }) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { config: { name: string } }).config.name).toBe("finance-updated");
  });

  it("created rule joins the classification vocabulary on next sync", async () => {
    const { loadRules } = await import("@/lib/pipeline/sync");
    const { users } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const rows = await getDb().select().from(users).where(eq(users.username, "drafts-admin"));
    const stored = await loadRules(getDb(), rows[0]!.id);
    const names = stored
      .filter((r) => r.type === "label")
      .map((r) => (r.config.type === "label" ? r.config.name : ""));
    expect(names).toContain("finance-updated");
  });
});
