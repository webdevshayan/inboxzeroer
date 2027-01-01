import { desc, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from "drizzle-orm/sqlite-core";

// Normative schema per contracts/data.md. Snake_case columns, camelCase exports.
// Enum-like values are CHECK constraints so every down block stays one statement.

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    imapHost: text("imap_host").notNull(),
    imapPort: integer("imap_port").notNull(),
    imapUser: text("imap_user").notNull(),
    // AES-256-GCM envelope per ADR-002: v1:<iv_b64>:<ciphertext_b64>:<tag_b64>.
    // Never selected into an API response; plaintext never persisted or logged.
    passwordEncrypted: text("password_encrypted").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    unique("accounts_user_imap_unique").on(t.userId, t.imapUser),
    check("accounts_port_range", sql`${t.imapPort} between 1 and 65535`),
  ],
);

// drafts is declared before emails so emails.draft_id can reference it;
// the bidirectional emails.draft_id <-> drafts.email_id pair is written in one
// transaction (contracts/data.md invariant).
export const drafts = sqliteTable(
  "drafts",
  {
    id: text("id").primaryKey(),
    emailId: text("email_id")
      .notNull()
      .references((): AnySQLiteColumn => emails.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [check("drafts_status_enum", sql`${t.status} in ('pending','approved','rejected')`)],
);

export const emails = sqliteTable(
  "emails",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    uid: integer("uid").notNull(),
    sender: text("sender").notNull(),
    subject: text("subject").notNull(),
    snippet: text("snippet").notNull(),
    receivedAt: integer("received_at").notNull(),
    labelAuto: text("label_auto"),
    draftId: text("draft_id").references((): AnySQLiteColumn => drafts.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    unique("emails_account_uid_unique").on(t.accountId, t.uid),
    check("emails_snippet_max", sql`length(${t.snippet}) <= 280`),
    index("emails_account_received_idx").on(t.accountId, desc(t.receivedAt)),
    index("emails_label_auto_idx").on(t.labelAuto),
  ],
);

export const rules = sqliteTable(
  "rules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    // NOTE: json_valid CHECK deliberately dropped (orchestrator decision #2) —
    // config_json is validated entirely in the zod layer (contracts/data.md).
    configJson: text("config_json").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check(
      "rules_type_enum",
      sql`${t.type} in ('label','vip_sender','auto_archive')`,
    ),
  ],
);
