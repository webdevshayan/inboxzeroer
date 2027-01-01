# InboxZeroer — System Architecture

Single-user, self-hosted email triage. Next.js 15 on Vercel, Turso (libsql) storage,
imapflow for mail, one OpenAI-compatible LLM. Privacy principle: the full email body
never persists and never leaves the box; only sender/subject/snippet (≤280 chars)
reaches the LLM.

## 1. Sync → classify → draft flow

```
 IMAP mailbox          Vercel (Next.js 15)                                Turso (libsql)
 ────────────          ───────────────────                                ──────────────
     │   POST /api/accounts/:id/sync  (session; ≤6/h per user)
     │           │
     │  ┌────────▼─────────────┐
     │  │ imapflow (READ ONLY) │ LOGIN with decrypted password (AES-256-GCM at rest)
     └─►│ EXAMINE mailbox      │ EXAMINE = read-only select; no flag writes (no STORE)
        │ UID SEARCH UNSEEN    │
        │   SINCE <N days>     │
        │ UID FETCH metadata   │ ENVELOPE + INTERNALDATE only — body NOT downloaded
        └────────┬─────────────┘
                 │ in-memory only
                 ▼
     ┌────────────────────────┐   full body   ┌──────────────────────────────┐
     │ snippet extract ≤280   │──(discard)──► │ never persisted, never re-read│
     │ HTML-strip, ws-normalize│              └──────────────────────────────┘
     └────────┬───────────────┘
              ▼
     ┌────────────────────────┐
     │ rules engine           │──auto_archive hit──► label=archive (zero LLM calls)
     │ (label / vip_sender /  │
     │  auto_archive)         │──no rule hit──────────────────────────────┐
     └────────┬───────────────┘                                           │
              │  emails row (sender, subject, snippet, received_at;       │
              │  label_auto NULL) ─────────────────────────────────► INSERT emails
              ▼                                              (UNIQUE account_id+uid)
     ┌────────────────────────────────────────────┐
     │ LLM classify(input = TriageInput)          │ sender + subject + snippet ONLY
     │ vocabulary: user's label rules + "other"   │ ≤2s/email; 30/min/user budget
     │ out-of-vocab answer → "other" (conf 0)     │
     └────────┬───────────────────────────────────┘
              ▼  label_auto = label
     ┌────────────────────────────────────────────┐
     │ LLM draft(input = TriageInput)             │ status = pending — ALWAYS
     └────────┬───────────────────────────────────┘
              ▼  drafts row (pending) + emails.draft_id link (one transaction)
     ┌────────────────────────────────────────────┐
     │ Dashboard: human review                    │
     │  approve → status=approved                 │ NO send path exists — the user
     │  reject  → status=rejected                 │ copies the approved text out
     └────────────────────────────────────────────┘
```

## 2. Data boundaries — what leaves the box

```
┌───────────────────── INSIDE (never leaves) ──────────────────────┐
│ full email body (transit memory during snippet extraction, gone) │
│ IMAP password (AES-256-GCM at rest; decrypted in RAM only)       │
│ ENCRYPTION_KEY · SESSION_SECRET · CRON_SECRET · DB auth token    │
│ LLM keys · TELEGRAM_BOT_TOKEN                                    │
│ logs: metadata only — no sender/subject/snippet values           │
└──────────────────────────────────────────────────────────────────┘
┌────── LEAVES (LLM API) ──────────────┐ ┌── LEAVES (digest, if token) ─┐
│ sender · subject · snippet (≤280)    │ │ counts by label · draft      │
│ — the only fields the LLM ever sees  │ │ counts · VIP sender+subject  │
└──────────────────────────────────────┘ │ (no draft bodies)            │
                                         └──────────────────────────────┘
```

## 3. Daily digest cron flow

```
Vercel Cron (Hobby floor: at most once per day)            ADR-003
        │  daily schedule registered in vercel.json
        ▼
POST /api/cron/digest   (Authorization: Bearer CRON_SECRET; wrong/absent → 401)
        │
        ├─► compute digest from Turso (pure query: label counts, VIP items,
        │   pending/approved drafts — no digest table, computed on demand)
        │
        ├─ TELEGRAM_BOT_TOKEN set ──► Telegram sendMessage ──► result logged
        │
        └─ token unset ──► graceful degradation: payload served by
                           GET /api/digest (dashboard view) + 1-line log summary
```

## 4. Trust boundaries and gates

| Boundary | Enforcement | Gate |
|---|---|---|
| LLM payload | TriageInput zod `.strict()` — only sender/subject/snippet | `llm privacy` |
| Body persistence | no body column; DB dump scan for body substrings | `sync privacy` |
| IMAP read-only | EXAMINE not SELECT; no STORE commands issued | `sync privacy` |
| Credentials at rest | AES-256-GCM envelope + AAD row binding (ADR-002) | `crypto` |
| Drafts never auto-send | no SMTP/send symbol anywhere in the codebase | `nosend` |
| Dashboard XSS | React text nodes only; no `dangerouslySetInnerHTML` | `xss` |
| Auth | session middleware, constant-time compare, rate limits | `auth` `ratelimit` |
| Cron | CRON_SECRET bearer only; unthrottled once authenticated | `digest` |
