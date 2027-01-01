import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GET as emailDetail } from "@/app/api/emails/[id]/route";
import { GET as listEmails } from "@/app/api/emails/route";
import { GET as draftDetail } from "@/app/api/drafts/[id]/route";
import { POST as approve } from "@/app/api/drafts/[id]/approve/route";
import { POST as reject } from "@/app/api/drafts/[id]/reject/route";
import { GET as listRules } from "@/app/api/rules/route";
import { DELETE as deleteRule } from "@/app/api/rules/[id]/route";
import { seedUserRow } from "../helpers";
import { getDb } from "@/lib/db/client";
import { accounts, drafts, emails, rules } from "@/lib/db/schema";
import { api, ensureMigrated, mintSession, setupTestEnv } from "../helpers";

// Gate: IDOR — user B must get 404 (never 403, never data) on user A's
// emails, drafts, accounts and rules.
setupTestEnv("idor");

let userA = "";
let userB = "";
let sessionA = "";
let sessionB = "";
let emailId = "";
let draftId = "";
let accountId = "";
let ruleId = "";

beforeAll(async () => {
  await ensureMigrated();
  userA = await seedUserRow("idor-a", "password-12-chars");
  userB = await seedUserRow("idor-b", "password-12-chars");
  sessionA = await mintSession(userA);
  sessionB = await mintSession(userB);
  accountId = crypto.randomUUID();
  emailId = crypto.randomUUID();
  draftId = crypto.randomUUID();
  ruleId = crypto.randomUUID();
  const db = getDb();
  await db.insert(accounts).values({
    id: accountId, userId: userA, imapHost: "h", imapPort: 993, imapUser: "a@x", passwordEncrypted: "v1:a:b:c", createdAt: 1,
  });
  await db.insert(emails).values({
    id: emailId, accountId, uid: 1, sender: "s@x", subject: "private", snippet: "secret snippet", receivedAt: 1,
  });
  await db.insert(drafts).values({
    id: draftId, emailId, body: "SECRET DRAFT BODY", status: "pending", createdAt: 1, updatedAt: 1,
  });
  await db.update(emails).set({ draftId, labelAuto: "finance" }).where(eq(emails.id, emailId));
  await db.insert(rules).values({
    id: ruleId, userId: userA, type: "label", configJson: JSON.stringify({ name: "finance" }), createdAt: 1,
  });
});

describe("cross-user access returns 404 (not 403, not data)", () => {
  it("GET /api/emails/:id of another user -> 404", async () => {
    const res = await emailDetail(api("GET", `/api/emails/${emailId}`, { cookie: sessionB }),
      { params: Promise.resolve({ id: emailId }) });
    expect(res.status).toBe(404);
    const text = await res.text();
    expect((JSON.parse(text) as { code: string }).code).toBe("NOT_FOUND");
    expect(text).not.toContain("secret snippet");
  });

  it("GET /api/emails list never leaks another user's rows", async () => {
    const res = await listEmails(api("GET", "/api/emails", { cookie: sessionB }));
    const body = (await res.json()) as { items: unknown[] };
    expect(body.items).toHaveLength(0);
    const own = await listEmails(api("GET", "/api/emails", { cookie: sessionA }));
    const ownBody = (await own.json()) as { items: { id: string }[] };
    expect(ownBody.items).toHaveLength(1);
  });

  it("GET /api/drafts/:id of another user -> 404, body never leaks", async () => {
    const res = await draftDetail(api("GET", `/api/drafts/${draftId}`, { cookie: sessionB }),
      { params: Promise.resolve({ id: draftId }) });
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain("SECRET DRAFT BODY");
  });

  it("approve/reject of another user's draft -> 404 and status unchanged", async () => {
    const res = await approve(api("POST", `/api/drafts/${draftId}/approve`, { cookie: sessionB }),
      { params: Promise.resolve({ id: draftId }) });
    expect(res.status).toBe(404);
    const stillPending = await getDb().select().from(drafts);
    expect(stillPending[0]!.status).toBe("pending");
    const rej = await reject(api("POST", `/api/drafts/${draftId}/reject`, { cookie: sessionB }),
      { params: Promise.resolve({ id: draftId }) });
    expect(rej.status).toBe(404);
  });

  it("rules are scoped: user B sees none and cannot delete user A's", async () => {
    const listed = await listRules(api("GET", "/api/rules", { cookie: sessionB }));
    expect(((await listed.json()) as { items: unknown[] }).items).toHaveLength(0);
    const del = await deleteRule(api("DELETE", `/api/rules/${ruleId}`, { cookie: sessionB }),
      { params: Promise.resolve({ id: ruleId }) });
    expect(del.status).toBe(404);
    const still = await getDb().select().from(rules);
    expect(still).toHaveLength(1);
  });
});
