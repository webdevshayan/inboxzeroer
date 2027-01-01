# InboxZeroer — Build Plan (M0–M6)

Self-hosted, single-user email triage agent over IMAP: sync unread mail as metadata
only (sender / subject / snippet), classify + label it with an LLM, draft replies for
human approval (never auto-send), and publish a daily digest. This document is the
build order; `contracts/` is normative; `docs/decisions/ADR-00*.md` records the why;
`docs/ARCHITECTURE.md` is the system view.

## Fixed stack

Next.js 15 (App Router) · TypeScript strict · Tailwind · Drizzle ORM + Turso (libsql)
· imapflow · OpenAI-compatible LLM API · Node 24 · Vercel (main-branch auto-deploy).
The production Turso database `inboxzeroer-prod` is provisioned by
`.github/workflows/provision-turso.yml` (`.github/` is off-limits to app changes).

## Environment contract (validated at boot, fail-fast)

| Variable | Req | Purpose / validation |
|---|---|---|
| `DATABASE_URL` | yes | `libsql://…` Turso URL for `inboxzeroer-prod` |
| `DATABASE_AUTH_TOKEN` | yes | Turso auth token |
| `AUTH_USERNAME` | no | Single-operator username; default `admin` |
| `AUTH_PASSWORD` | yes | Single-operator password, ≥ 12 chars |
| `SESSION_SECRET` | yes | ≥ 32 bytes; HMAC key for session cookies |
| `ENCRYPTION_KEY` | yes | Exactly 32 bytes decoded (base64 or hex); AES-256-GCM key (ADR-002) |
| `OPENAI_API_KEY` | one of | OpenAI-compatible provider key (ADR-001) |
| `OPENROUTER_API_KEY` | one of | OpenRouter key; base URL `https://openrouter.ai/api/v1` |
| `LLM_MODEL` | no | Model id; default in `contracts/llm.md` |
| `TELEGRAM_BOT_TOKEN` | no | Digest channel (ADR-003); absent → dashboard + log fallback |
| `RESEND_API_KEY` | no | Reserved; deliberately not wired in v1 (ADR-003) |
| `CRON_SECRET` | yes | Bearer secret for `POST /api/cron/digest` |
| `SYNC_WINDOW_DAYS` | no | Sync lookback window in days; default `14` |

Exactly one of `OPENAI_API_KEY` / `OPENROUTER_API_KEY` is required; if both are set,
`OPENAI_API_KEY` wins (ADR-001).

## Global gates (apply to every milestone)

| Rule | Gate (npm test script) |
|---|---|
| TypeScript strict, no `any` crossing module boundaries | `npm run typecheck` |
| Lint clean | `npm run lint` |
| Boot fails fast, naming each invalid/missing env var | `env` |
| No secret value ever appears in a log line or error response | `nolog` |
| Every schema change ships a reversible migration | `migrations` |
| No `dangerouslySetInnerHTML` anywhere in `app/` or `components/` | `xss` |
| No outbound email/send capability exists in the codebase | `nosend` |

This docs phase adds no CI workflow (`.github/` untouched): the gates above are npm
scripts that MUST exist by M0 and are the CI-of-record contract for the builder.

## Milestones (build order; a milestone ships only with its gate green)

### M0 — Scaffold, data layer, env validation
Scope: Next.js 15 App Router + Tailwind scaffold; strict tsconfig; npm scripts
`dev/build/start/test/lint/typecheck/migrate`; Drizzle client wired to Turso; schema
exactly per `contracts/data.md`; reversible migrations checked in; zod env module;
`GET /health`; `vercel.json` registering `POST /api/cron/digest` daily (Hobby floor —
M6 / ADR-003).
Test gate: `npm run typecheck && npm run lint && npm test -- env migrations health xss nosend`.
Acceptance: boot without a required var exits non-zero naming the first offender;
`/health` returns `{"ok":true}` JSON, no auth, no secret-bearing fields; migrate a clean
temp DB → run each `-- down:` block → re-migrate → schema dump hash identical; production
build succeeds on Node 24.

### M1 — Auth (single-user, self-hosted)
Scope: `users` row seeded idempotently at boot from `AUTH_USERNAME`/`AUTH_PASSWORD`
(scrypt + per-row salt, refreshed when env changes); login/logout/session routes; signed
session cookie `iz_session` (HttpOnly, Secure, SameSite=Lax, Path=/, 7-day TTL,
HMAC-SHA256 over `{uid,iat,exp}` with `SESSION_SECRET`); middleware guarding `/api/*`
except `/health`, login, and cron; per-IP login rate limit.
Test gate: `npm test -- auth ratelimit`.
Acceptance: unknown username and wrong password return the byte-identical 401 envelope
`{"error":"invalid credentials"}` (no enumeration; response-equality test); credential
compare is constant-time; Set-Cookie flags asserted; 11th login within one minute from
one IP → 429 envelope; every protected route without a session → 401; logout clears the
cookie; boot with a changed `AUTH_PASSWORD` accepts the new password on next login.

### M2 — IMAP account connection
Scope: accounts CRUD per `contracts/api.md`; password stored only as `password_encrypted`
(AES-256-GCM envelope, ADR-002); a live IMAP connection check runs before save.
Test gate: `npm test -- crypto accounts`.
Acceptance: round-trip test (encrypt→decrypt equals plaintext); encrypting the same
plaintext twice yields different ciphertext (random IV); decrypt with a wrong key fails
closed (throws, never returns bytes); ciphertext bound to its row via AAD — transplanting
it onto another account row fails decryption; no API response ever contains
`password_encrypted` (response-shape test); duplicate `(user_id, imap_user)` → 409;
IMAP check failure → 502 `IMAP_UNREACHABLE` envelope and no row persisted.

### M3 — Inbox sync (imapflow, metadata-only)
Scope: `POST /api/accounts/:id/sync` (rate-limited 6/h/user); imapflow connects with the
decrypted password; `UID SEARCH UNSEEN SINCE` within `SYNC_WINDOW_DAYS`; fetches
ENVELOPE + INTERNALDATE only (body never downloaded); extracts snippet ≤280 chars from
the text part in memory; upserts emails; mailbox is read-only (EXAMINE, no STORE).
Test gate: `npm test -- sync privacy`.
Acceptance: fixture IMAP server yields rows with exactly (account_id, uid, sender,
subject, snippet ≤280, received_at) and `label_auto` NULL; the schema has no body column
and a DB-dump scan finds zero body substrings; issued IMAP commands asserted to contain
no STORE/flag mutation; re-sync of the same mailbox inserts zero duplicates (unique
`account_id+uid`); unreachable server → 502 envelope; sync returns
`{synced, labeled, failed}` and is idempotent.

### M4 — LLM classify + auto-label
Scope: provider client (ADR-001); `classify(TriageInput, labels)` per `contracts/llm.md`;
vocabulary = names of the user's `label` rules + `other`; per-user classify budget
(30/min) and ≤2s/email AbortController timeout; failures degrade labels, never the sync.
Test gate: `npm test -- llm classify privacy`.
Acceptance: recorded fake-transport payload contains exactly the keys
`sender/subject/snippet` with snippet ≤280 (privacy contract test); a 300-char snippet
is truncated, not rejected; an LLM answer outside the vocabulary coerces to `other`
(confidence 0, never stored verbatim); malformed JSON retries once, then the step fails
(label stays NULL, email queued for next sync); a stalled transport aborts at ~2s
(±500ms); the 31st classification within a minute for one user skips classification that
run (counted in `failed`); LLM endpoint down → sync still completes with labels NULL.

### M5 — Draft replies + rules
Scope: draft generation per `contracts/llm.md` for classified emails lacking a draft;
created with status `pending`; approve/reject transitions; rules CRUD with the
discriminated union in `contracts/data.md`; `auto_archive` rules short-circuit the LLM;
`vip_sender` rules flag digest inclusion.
Test gate: `npm test -- drafts rules nosend`.
Acceptance: every draft row is created `pending`; transitions pending→approved and
pending→rejected succeed, approved/rejected→anything → 409; `nosend` asserts no SMTP/send
module or outbound-email symbol exists (the human copies approved text out); an
`auto_archive` match labels the email with zero LLM calls (transport assertion); a
`vip_sender` match includes sender+subject in the digest regardless of label; rule
configs violating the union schema → 422.

### M6 — Dashboard + daily digest
Scope: dashboard pages (email list by label, draft review with approve/reject, digest
view calling `GET /api/digest`); `POST /api/digest/run` (manual, rate-limited);
`POST /api/cron/digest` (Bearer `CRON_SECRET`) registered daily in `vercel.json`;
delivery per ADR-003: Telegram when `TELEGRAM_BOT_TOKEN` is set, else dashboard + log.
Test gate: `npm test -- digest dashboard xss` plus the e2e happy path below.
Acceptance: e2e — seed account → sync fixture → classify (fake LLM) → draft pending →
approve → digest shows label counts, VIP items and the approved draft; cron request with
a wrong/missing bearer → 401; with `TELEGRAM_BOT_TOKEN` unset the run logs a one-line
summary and `GET /api/digest` still returns the full payload (fallback test); with the
token set against a fake Telegram endpoint, exactly one sendMessage POST is asserted;
draft bodies render as plain text (`xss` gate); the cron schedule is daily.

## Known constraints (documented honestly)

- Vercel Hobby cron has a daily floor — finer schedules are unavailable;
  `/api/cron/digest` therefore runs at most once per day (ADR-003).
- Rate limiters are in-memory and per-instance on serverless Vercel: limits are
  best-effort ceilings, not hard global guarantees (`contracts/api.md`).
- Digests are computed on demand; no digest table exists (schema is fixed by spec).
- `RESEND_API_KEY` is intentionally unwired in v1; email delivery of digests is a
  future sink behind the ADR-003 delivery interface.
