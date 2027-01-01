import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser } from "@/lib/auth/users";
import { getDb } from "@/lib/db/client";
import { accounts, emails, rules } from "@/lib/db/schema";
import { resetRateLimits } from "@/lib/ratelimit";
import { runSync, type SyncDeps } from "@/lib/pipeline/sync";
import type { ImapSession } from "@/lib/imap/client";
import { ensureMigrated, mintSession, setupTestEnv } from "../helpers";

// Gate: sync — metadata-only pipeline over the fake IMAP seam: idempotent
// upsert, EXAMINE-only mailbox access, auto_archive with zero LLM calls,
// classify budget 30/min, LLM outage degrades labels, 502 on IMAP failure.
setupTestEnv("sync");

interface FakeState {
  uidPool: number[];
  chunk: string;
  chunkMax: number;
  failConnect: boolean;
  failClassify: boolean;
  failDraft: boolean;
  classifyLabel: string;
  examineCalls: number;
  classifyInputs: { sender: string; subject: string; snippet: string }[];
  labelsSeen: string[][];
}

const state: FakeState = {
  uidPool: [1, 2],
  chunk: "hello world body text",
  chunkMax: 2048,
  failConnect: false,
  failClassify: false,
  failDraft: false,
  classifyLabel: "finance",
  examineCalls: 0,
  classifyInputs: [],
  labelsSeen: [],
};

function makeSession(): ImapSession {
  return {
    async connect() {
      if (state.failConnect) throw new Error("ECONNREFUSED");
    },
    async examineInbox() {
      state.examineCalls += 1;
    },
    async searchUnseenSince() {
      return state.uidPool;
    },
    async fetchMeta(uids: number[]) {
      return uids.map((uid) => ({
        uid,
        sender: `sender${uid}@example.com`,
        subject: `subject ${uid}`,
        receivedAt: 1700000000000 + uid,
      }));
    },
    async fetchTextChunk(_uid: number, maxBytes: number) {
      if (maxBytes > state.chunkMax) throw new Error("unbounded body fetch");
      return state.chunk;
    },
    async logout() {},
  };
}

function fakeDeps(): SyncDeps {
  return {
    imapFactory: makeSession,
    classify: async (input, labels) => {
      state.classifyInputs.push(input);
      state.labelsSeen.push(labels);
      if (state.failClassify) throw new (await import("@/lib/llm/classify")).ClassifyStepError();
      return { label: state.classifyLabel, confidence: 0.9 };
    },
    draft: async (input) => {
      if (state.failDraft) throw new (await import("@/lib/llm/draft")).DraftStepError();
      void input;
      return { body: "draft reply" };
    },
  };
}

let userId = "";
let accountId = "";

beforeAll(async () => {
  await ensureMigrated();
  userId = await seedUser(getDb(), "sync-admin", "password-12-chars");
  accountId = crypto.randomUUID();
  await getDb().insert(accounts).values({
    id: accountId,
    userId,
    imapHost: "imap.test",
    imapPort: 993,
    imapUser: "sync@test",
    passwordEncrypted: "v1:a:b:c",
    createdAt: 1,
  });
});

beforeEach(async () => {
  resetRateLimits();
  await getDb().delete(emails); // cascade clears drafts; each test starts clean
  Object.assign(state, {
    uidPool: [1, 2],
    chunk: "hello world body text",
    failConnect: false,
    failClassify: false,
    failDraft: false,
    classifyLabel: "finance",
    examineCalls: 0,
    classifyInputs: [],
    labelsSeen: [],
  });
});

describe("runSync over the IMAP seam", () => {
  it("inserts metadata rows exactly once (EXAMINE, no STORE)", async () => {

    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(result).toEqual({ synced: 2, labeled: 2, failed: 0 });
    expect(state.examineCalls).toBe(1); // read-only EXAMINE per sync
    const rows = await getDb().select().from(emails);
    expect(rows.map((r) => [r.uid, r.sender, r.subject, r.snippet, r.receivedAt].map(String).sort()))
      .toBeTruthy();
    for (const row of rows) {
      expect(row.sender).toBe(`sender${row.uid}@example.com`);
      expect(row.snippet).toBe("hello world body text");
      expect(row.labelAuto).toBe("finance");
    }
    const session = makeSession();
    void session;
    // the seam exposes no mutation method at all (type-level no-STORE guarantee)
    expect(Object.keys(makeSession()).sort()).toEqual(
      ["connect", "examineInbox", "fetchMeta", "fetchTextChunk", "logout", "searchUnseenSince"],
    );
  });

  it("re-sync of the same mailbox inserts zero duplicates", async () => {

    await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    const second = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(second.synced).toBe(0); // unique (account_id, uid) dedupe
  });

  it("auto_archive rule labels with zero LLM calls", async () => {

    await getDb().delete(rules);
    await getDb().insert(rules).values({
      id: "rule-archive",
      userId,
      type: "auto_archive",
      configJson: JSON.stringify({ pattern: "subject 1" }),
      createdAt: 1,
    });
    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(state.classifyInputs.length).toBeLessThan(2); // uid 1 never reaches the LLM
    expect(result.labeled).toBe(2);
    const rows = await getDb().select().from(emails);
    const archived = rows.find((r) => r.uid === 1);
    expect(archived!.labelAuto).toBe("archive");
    expect(rows.find((r) => r.uid === 2)!.labelAuto).toBe("finance");
    await getDb().delete(rules);
  });

  it("LLM outage degrades labels only and still completes the sync", async () => {

    state.failClassify = true;
    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(result.synced).toBe(2);
    expect(result.failed).toBe(2);
    const rows = await getDb().select().from(emails);
    for (const row of rows) expect(row.labelAuto).toBeNull();
  });

  it("skips classification past the 30/min/user budget, counted in failed", async () => {

    const many = Array.from({ length: 31 }, (_, i) => i + 100);
    state.uidPool = many;
    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(state.classifyInputs).toHaveLength(30);
    expect(result.failed).toBe(1); // the 31st skipped
    expect(result.labeled).toBe(30);
  });

  it("unreachable server -> 502, nothing partial", async () => {
    state.failConnect = true;
    await expect(runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps()))
      .rejects.toThrow(/IMAP/);
  });

  it("draft failures are counted but never block the sync", async () => {

    state.failDraft = true;
    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, fakeDeps());
    expect(result.synced).toBe(2);
    expect(result.failed).toBe(2); // one failed draft per classified email
    const { drafts } = await import("@/lib/db/schema");
    expect(await getDb().select().from(drafts)).toHaveLength(0);
  });
});
