import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeDigest, digestSummary, toTelegramText } from "@/lib/pipeline/digest";
import { ensureMigrated, setupTestEnv } from "../helpers";
import { getDb } from "@/lib/db/client";
import { accounts, drafts, emails, rules, users } from "@/lib/db/schema";

// Gate: digest — computed on demand; VIP inclusion regardless of label;
// telegram text strips draft bodies (ADR-003 boundary).
setupTestEnv("digest-unit");

let seeded = false;
const uidA = "user-a";
const uidB = "user-b";

async function seedFixtures(): Promise<void> {
  const db = getDb();
  await db.insert(users).values([
    { id: uidA, username: "a", passwordHash: "scrypt:00:00", createdAt: 1 },
    { id: uidB, username: "b", passwordHash: "scrypt:00:00", createdAt: 1 },
  ]);
  const accA = crypto.randomUUID();
  await db.insert(accounts).values({
    id: accA, userId: uidA, imapHost: "h", imapPort: 993, imapUser: "a@x", passwordEncrypted: "v1:a:b:c", createdAt: 1,
  });
  await db.insert(emails).values([
    { id: "e1", accountId: accA, uid: 1, sender: "vip@example.com", subject: "board deck", snippet: "s", receivedAt: 100, labelAuto: "finance" },
    { id: "e2", accountId: accA, uid: 2, sender: "vip@example.com", subject: "urgent", snippet: "s", receivedAt: 200, labelAuto: "other" },
    { id: "e3", accountId: accA, uid: 3, sender: "bulk@example.com", subject: "newsletter", snippet: "s", receivedAt: 300, labelAuto: "finance" },
    { id: "e4", accountId: accA, uid: 4, sender: "x@example.com", subject: "no label", snippet: "s", receivedAt: 400, labelAuto: null },
  ]);
  await db.insert(rules).values({
    id: "r1", userId: uidA, type: "vip_sender", configJson: JSON.stringify({ address: "vip@example.com" }), createdAt: 1,
  });
  await db.insert(drafts).values([
    { id: "d1", emailId: "e1", body: "SECRET-DRAFT-BODY-A", status: "pending", createdAt: 1, updatedAt: Date.now() },
    { id: "d2", emailId: "e3", body: "SECRET-DRAFT-BODY-B", status: "approved", createdAt: 1, updatedAt: Date.now() },
  ]);
}

describe("digest computation", () => {
  beforeEach(async () => {
    if (!seeded) {
      await ensureMigrated();
      await seedFixtures();
      seeded = true;
    }
  });

  it("counts labels and unclassified emails", async () => {
    const digest = await computeDigest(getDb(), uidA);
    expect(digest.labelCounts).toEqual({ finance: 2, other: 1, unclassified: 1 });
    expect(digest.generatedAt).toBeGreaterThan(0);
  });

  it("includes VIP items regardless of label, scoped to the user", async () => {
    const digest = await computeDigest(getDb(), uidA);
    const senders = digest.vipItems.map((v) => v.sender);
    expect(senders).toEqual(["vip@example.com", "vip@example.com"]);
    expect(digest.vipItems.map((v) => v.subject).sort()).toEqual(["board deck", "urgent"]);
  });

  it("returns pending and approved drafts with bodies for the dashboard", async () => {
    const digest = await computeDigest(getDb(), uidA);
    expect(digest.pendingDrafts).toHaveLength(1);
    expect(digest.pendingDrafts[0]!.body).toContain("SECRET-DRAFT-BODY-A");
    expect(digest.approvedDrafts).toHaveLength(1);
    expect(digest.approvedDrafts[0]!.body).toContain("SECRET-DRAFT-BODY-B");
  });

  it("telegram text carries counts and VIP subjects but never draft bodies", async () => {
    const digest = await computeDigest(getDb(), uidA);
    const text = toTelegramText(digest);
    expect(text).toContain("finance: 2");
    expect(text).toContain("VIP: vip@example.com — urgent");
    expect(text).toContain("Pending drafts: 1");
    expect(text).not.toContain("SECRET-DRAFT-BODY-A");
    expect(text).not.toContain("SECRET-DRAFT-BODY-B");
  });

  it("log summary line carries counts only (nolog)", async () => {
    const digest = await computeDigest(getDb(), uidA);
    const line = digestSummary(digest);
    expect(line).toMatch(/labels\[/);
    expect(line).not.toContain("vip@example.com");
    expect(line).not.toContain("SECRET-DRAFT-BODY");
  });

  it("no-scoped digest for a user with nothing", async () => {
    const digest = await computeDigest(getDb(), uidB);
    expect(digest.labelCounts).toEqual({});
    expect(digest.vipItems).toEqual([]);
    expect(digest.pendingDrafts).toEqual([]);
  });

  it("deliverDigest falls back to dashboard + one log line without a token", async () => {
    const { deliverDigest } = await import("@/lib/pipeline/digest");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const digest = await computeDigest(getDb(), uidA);
    const sink = await deliverDigest(digest);
    expect(sink).toBe("dashboard");
    expect(logSpy).toHaveBeenCalledTimes(1);
    const logged = String(logSpy.mock.calls[0]![0]);
    expect(logged).not.toContain("vip@example.com");
    logSpy.mockRestore();
  });
});
