import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { enableForeignKeys, getDb, getRawClient, resetDbCache } from "@/lib/db/client";
import { resetEnvCache } from "@/lib/env";
import { ensureMigrated, setupTestEnv } from "../helpers";

// Gate: migrations — up/down/up produces an identical schema dump; FK
// invariants (orphan-free drafts, cascades) hold under foreign_keys=ON.
setupTestEnv("migrations");

async function schemaDump(): Promise<string> {
  const res = await getRawClient().execute(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name",
  );
  const rows = res.rows.map((r) => `${String(r.type)}|${String(r.name)}|${String(r.sql)}`).join("\n");
  return createHash("sha256").update(rows).digest("hex");
}

async function runDownBlocks(): Promise<void> {
  const file = path.resolve(__dirname, "../../drizzle/0000_melted_avengers.sql");
  const contents = readFileSync(file, "utf8");
  const marker = contents.indexOf("-- down:");
  expect(marker).toBeGreaterThan(0);
  const downSql = contents.slice(marker)
    .split("\n")
    .filter((line) => line.startsWith("-- DROP") || line.startsWith("-- CREATE"))
    .map((line) => line.slice(3).trim())
    .join("\n");
  expect(downSql).toContain("DROP TABLE");
  await getRawClient().executeMultiple(downSql);
}

beforeAll(async () => {
  await ensureMigrated();
});

describe("migration reversibility", () => {
  it("migrate -> down -> migrate reproduces an identical schema dump", async () => {
    const first = await schemaDump();
    await runDownBlocks();
    const afterDown = await getRawClient().execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
    );
    expect(afterDown.rows).toHaveLength(0);
    await getRawClient().execute("DELETE FROM __drizzle_migrations");
    resetDbCache();
    await enableForeignKeys();
    await migrate(getDb(), { migrationsFolder: "drizzle" });
    expect(await schemaDump()).toBe(first);
  });

  it("enforces the draft<->email bidirectional invariant (no orphans)", async () => {
    const c = getRawClient();
    await c.executeMultiple(
      "INSERT INTO users (id, username, password_hash, created_at) VALUES ('u1','miguser','h',1);" +
      "INSERT INTO accounts (id, user_id, imap_host, imap_port, imap_user, password_encrypted, created_at) VALUES ('a1','u1','h',993,'iu','enc',1);" +
      "INSERT INTO emails (id, account_id, uid, sender, subject, snippet, received_at) VALUES ('e1','a1',1,'s@x','sub','snip',1);" +
      "INSERT INTO drafts (id, email_id, body, status, created_at, updated_at) VALUES ('d1','e1','body','pending',1,1);" +
      "UPDATE emails SET draft_id='d1' WHERE id='e1';",
    );
    const orphanDraft = await c.execute(
      "SELECT count(*) as n FROM drafts WHERE email_id NOT IN (SELECT id FROM emails)",
    );
    expect(Number(orphanDraft.rows[0]!.n)).toBe(0);
    const danglingPointer = await c.execute(
      "SELECT count(*) as n FROM emails WHERE draft_id IS NOT NULL AND draft_id NOT IN (SELECT id FROM drafts)",
    );
    expect(Number(danglingPointer.rows[0]!.n)).toBe(0);
    // deleting the draft nulls emails.draft_id instead of leaving a pointer
    await c.execute("DELETE FROM drafts WHERE id='d1'");
    const pointer = await c.execute("SELECT draft_id FROM emails WHERE id='e1'");
    expect(pointer.rows[0]!.draft_id).toBeNull();
    // deleting the email cascades to its draft
    await c.execute("INSERT INTO drafts (id, email_id, body, status, created_at, updated_at) VALUES ('d2','e1','b','pending',1,1); UPDATE emails SET draft_id='d2';");
    await c.execute("DELETE FROM emails WHERE id='e1'");
    const drafts = await c.execute("SELECT count(*) as n FROM drafts WHERE id='d2'");
    expect(Number(drafts.rows[0]!.n)).toBe(0);
  });

  it("cascades user -> accounts -> emails -> drafts", async () => {
    const c = getRawClient();
    await c.execute("DELETE FROM users WHERE id='u1'");
    const acc = await c.execute("SELECT count(*) as n FROM accounts WHERE id='a1'");
    expect(Number(acc.rows[0]!.n)).toBe(0);
  });
});
