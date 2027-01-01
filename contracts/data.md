# Data Contract — Drizzle ORM + Turso (libsql)

Normative schema. DB column names are snake_case; Drizzle exports camelCase. All ids are
TEXT UUIDs (`crypto.randomUUID()`). All `*_at` columns are INTEGER epoch milliseconds
(UTC). Enum-like values are CHECK constraints, not FK lookup tables, so each change has
a one-statement down block. Gates are npm test scripts defined in M0 (plan.md).

## Tables

### users

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| username | TEXT | NOT NULL UNIQUE (single row in practice) |
| password_hash | TEXT | NOT NULL — scrypt(AUTH_PASSWORD, per-row salt) |
| created_at | INTEGER | NOT NULL |

Seeding is idempotent at boot: upsert by username; verify the stored hash against the
current env and rehash when env changed. Gate: `env` + `auth`.

### accounts

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| user_id | TEXT | NOT NULL FK→users.id ON DELETE CASCADE |
| imap_host | TEXT | NOT NULL |
| imap_port | INTEGER | NOT NULL CHECK (imap_port BETWEEN 1 AND 65535) |
| imap_user | TEXT | NOT NULL |
| password_encrypted | TEXT | NOT NULL — semantics below |
| created_at | INTEGER | NOT NULL |

UNIQUE (user_id, imap_user) — one credential set per operator per mailbox.
Gate: `crypto`, `accounts` (409 on duplicate; redaction shape test).

### emails

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| account_id | TEXT | NOT NULL FK→accounts.id ON DELETE CASCADE |
| uid | INTEGER | NOT NULL — IMAP UID within the mailbox |
| sender | TEXT | NOT NULL — single RFC 5322 From address |
| subject | TEXT | NOT NULL — empty string allowed, never NULL |
| snippet | TEXT | NOT NULL CHECK (length(snippet) <= 280) |
| received_at | INTEGER | NOT NULL — IMAP INTERNALDATE |
| label_auto | TEXT | NULL — vocabulary per contracts/llm.md; NULL = unclassified |
| draft_id | TEXT | NULL FK→drafts.id ON DELETE SET NULL |

UNIQUE (account_id, uid) — dedupe key for idempotent re-sync.
Secondary indexes: emails(account_id, received_at DESC), emails(label_auto).
Gate: `sync privacy` (no body column exists; dump scan finds zero body text).

### drafts

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| email_id | TEXT | NOT NULL FK→emails.id ON DELETE CASCADE |
| body | TEXT | NOT NULL |
| status | TEXT | NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')) |
| created_at | INTEGER | NOT NULL |
| updated_at | INTEGER | NOT NULL |

Gate: `drafts` (transition matrix test in plan.md M5).

### rules

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| user_id | TEXT | NOT NULL FK→users.id ON DELETE CASCADE |
| type | TEXT | NOT NULL CHECK (type IN ('label','vip_sender','auto_archive')) |
| config_json | TEXT | NOT NULL CHECK (json_valid(config_json)) |
| created_at | INTEGER | NOT NULL |

`config_json` is a discriminated union by `type`:
- `label`: `{"name": string}` — non-empty, ≤40 chars; name joins the label vocabulary.
- `vip_sender`: `{"address": string}` — lowercase email address.
- `auto_archive`: `{"pattern": string}` — case-insensitive substring matched against the
  sender address or the subject.
If `json_valid` is unavailable on the target Turso build, the CHECK is dropped and
validation lives entirely in the zod layer (note it in the migration header).
Gate: `rules` (union schema test; 422 on invalid config).

## Invariant: emails.draft_id ↔ drafts.email_id

The bidirectional reference is a deliberate spec shape. Writes happen in ONE transaction
that inserts/updates both rows together — never separately. Cascade semantics: deleting
an email cascades to its draft; deleting a draft sets `emails.draft_id` back to NULL.
Gate: `migrations` + `drafts` (orphan-invariant test: no draft without its email row, no
`emails.draft_id` pointing at a missing draft).

## Encrypted column semantics (ADR-002)

- `password_encrypted` holds `v1:<iv_b64>:<ciphertext_b64>:<tag_b64>`: AES-256-GCM,
  fresh 12-byte IV per write, 16-byte auth tag, AAD = `<account_id>:<imap_user>` so
  ciphertext cannot be replayed onto a different row.
- Key source: `ENCRYPTION_KEY` env, exactly 32 bytes decoded (base64 or hex), validated
  at boot. The plaintext password is never persisted, logged, or returned by any API.
- v1 has no online rotation: rotating `ENCRYPTION_KEY` means re-saving each account
  (decrypt with the old key from a trusted shell, re-encrypt through the API).
- The column is never selected into an API response; the Drizzle table export keeps it
  internal. Gate: `crypto` (round-trip, wrong-key fail-closed, AAD replay, random-IV
  divergence) + `accounts` (redaction shape test).

## Migration rules (reversible)

1. Generated with `drizzle-kit generate`; files checked in under `drizzle/`; applied via
   `npm run migrate`.
2. Append-only: an applied migration is never edited; corrections are new migrations.
3. Every migration ends with a `-- down:` block containing the exact reverse SQL.
4. Reversibility gate: `migrations` runs on a temp DB — migrate → execute the down
   block(s) → migrate again → schema dump hash identical to the first migrate.
5. Additive-first: renames/type changes are add new column → backfill → drop old, as
   separate migrations; any destructive step needs a data-preservation note in the
   migration header.
6. CHECK constraints are preferred over FK lookup tables so every down block stays one
   statement per change.
