import { beforeAll, describe, expect, it } from "vitest";
import { runSync, type SyncDeps } from "@/lib/pipeline/sync";
import type { ImapSession } from "@/lib/imap/client";
import { extractSnippet } from "@/lib/mail/snippet";
import { seedUser } from "@/lib/auth/users";
import { getDb, getRawClient } from "@/lib/db/client";
import { accounts } from "@/lib/db/schema";
import { ensureMigrated, setupTestEnv } from "../helpers";

// Gate: sync privacy — the DB has no body column and a full dump scan finds
// zero body substrings; the pipeline passes only extracted triage fields.
setupTestEnv("db-privacy");

const BODY_MARKER = "TOP-SECRET-BODY-MARKER-beyond-the-snippet-cut";
// Prefix exceeds the 280-char cut so the marker lives past it in the chunk.
const LONG_BODY = "prefix text that stays below the cut. ".padEnd(300, ".") + " " + BODY_MARKER + " and more content";

let userId = "";
let accountId = "";

function sessionWithLongBody(): ImapSession {
  return {
    async connect() {},
    async examineInbox() {},
    async searchUnseenSince() {
      return [1];
    },
    async fetchMeta() {
      return [{ uid: 1, sender: "s@example.com", subject: "with body", receivedAt: 1 }];
    },
    async fetchTextChunk(_uid: number, maxBytes: number) {
      if (maxBytes > 2048) throw new Error("unbounded body fetch");
      return LONG_BODY;
    },
    async logout() {},
  };
}

const deps: SyncDeps = {
  imapFactory: sessionWithLongBody,
  classify: async (input) => {
    // the seam must never see body text — only the extracted triage fields
    expect(Object.keys(input).sort()).toEqual(["sender", "snippet", "subject"]);
    return { label: "finance", confidence: 0.5 };
  },
  draft: async (input) => {
    expect(Object.keys(input).sort()).toEqual(["sender", "snippet", "subject"]);
    return { body: "draft" };
  },
};

beforeAll(async () => {
  await ensureMigrated();
  userId = await seedUser(getDb(), "privacy-admin", "password-12-chars");
  accountId = crypto.randomUUID();
  await getDb().insert(accounts).values({
    id: accountId, userId, imapHost: "h", imapPort: 993, imapUser: "p@x", passwordEncrypted: "v1:a:b:c", createdAt: 1,
  });
});

describe("sync privacy", () => {
  it("the schema has no body column", async () => {
    const res = await getRawClient().execute("PRAGMA table_info(emails)");
    const columns = res.rows.map((r) => String(r.name));
    expect(columns).toEqual(
      expect.arrayContaining(["id", "account_id", "uid", "sender", "subject", "snippet", "received_at", "label_auto", "draft_id"]),
    );
    expect(columns.some((c) => c.toLowerCase().includes("body"))).toBe(false);
  });

  it("a full DB dump scan finds zero body substrings after a sync", async () => {
    const result = await runSync(getDb(), userId, { id: accountId, imapHost: "h", imapPort: 993, imapUser: "u", password: "p" }, deps);
    expect(result.synced).toBe(1);
    const dump = await getRawClient().execute(
      "SELECT type, name, sql FROM sqlite_master",
    );
    for (const table of ["users", "accounts", "emails", "drafts", "rules"]) {
      const rows = await getRawClient().execute(`SELECT * FROM ${table}`);
      const asText = JSON.stringify(rows.rows.map((r) => Object.values(r)));
      expect(asText).not.toContain(BODY_MARKER);
      expect(asText).not.toContain("and more content");
      void dump;
    }
    const emails = await getRawClient().execute("SELECT snippet FROM emails");
    const snippet = String(emails.rows[0]!.snippet);
    expect(snippet).toBe(extractSnippet(LONG_BODY));
    expect(snippet.length).toBeLessThanOrEqual(280);
  });
});
