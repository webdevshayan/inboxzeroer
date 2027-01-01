# API Contract

All handlers return JSON. Errors use the envelope below; success shapes are per route.
Base path `/api`. Gates are npm test scripts from plan.md M0.

## Error envelope

```json
{ "error": "<human-readable message>", "code": "<machine code>" }
```

| code | HTTP | meaning |
|---|---|---|
| AUTH_REQUIRED | 401 | no/invalid session (or bad cron bearer on `/api/cron/*`) |
| AUTH_INVALID | 401 | login failed — message is always `invalid credentials` |
| RATE_LIMITED | 429 | limiter budget exhausted; response carries a Retry-After header |
| VALIDATION_FAILED | 422 | zod rejection of body/query/params |
| NOT_FOUND | 404 | unknown id |
| CONFLICT | 409 | duplicate account, or illegal draft status transition |
| IMAP_UNREACHABLE | 502 | upstream IMAP connect/auth failure |
| LLM_ERROR | 502 | LLM provider failure (classify/draft degrade; sync itself still succeeds) |
| INTERNAL | 500 | unexpected; details logged, never echoed to the client |

## Auth middleware

- Session cookie `iz_session`: HMAC-SHA256-signed token `{uid, iat, exp}` keyed by
  `SESSION_SECRET`; TTL 7 days; flags HttpOnly, Secure, SameSite=Lax, Path=/.
- Next.js middleware protects every `/api/*` route except `GET /health`,
  `POST /api/auth/login`, and `POST /api/cron/digest` (bearer `CRON_SECRET` instead of a
  session).
- Login compare is constant-time (scrypt verify). Unknown username and wrong password
  produce the byte-identical `invalid credentials` response — no user enumeration.
- Rate limits are in-memory token buckets, per instance. On serverless Vercel this makes
  them best-effort ceilings rather than global guarantees — an honest limitation,
  tested per instance.

## Rate limits

| scope | limit |
|---|---|
| `POST /api/auth/login` | 10/min per IP |
| `POST /api/accounts/:id/sync` | 6/hour per user |
| classify step (inside sync) | 30/min per user; ≤2s per email timeout |
| `POST /api/digest/run` | 4/hour per user |
| `/api/cron/digest` | unthrottled; gated by bearer secret only |

## Route table

| Method | Path | Auth | Request | Success | Notes |
|---|---|---|---|---|---|
| GET | /health | none | – | 200 `{"ok":true,"version":"<semver>"}` | JSON; never exposes env, secrets, or DB state |
| POST | /api/auth/login | rate-limited | `{username,password}` | 200 `{"ok":true}` + Set-Cookie | 401 AUTH_INVALID; 429 RATE_LIMITED |
| POST | /api/auth/logout | session | – | 200 `{"ok":true}` | clears the cookie |
| GET | /api/auth/session | session | – | 200 `{username,expiresAt}` | |
| GET | /api/accounts | session | – | 200 `[{id,imapHost,imapPort,imapUser,createdAt}]` | password field never present |
| POST | /api/accounts | session | `{imapHost,imapPort,imapUser,password}` | 201 `{id,…}` | live IMAP check first; failure → 502, no row persisted; duplicate → 409 |
| PATCH | /api/accounts/:id | session | subset of the POST fields | 200 `{…}` | new password re-encrypted; IMAP re-checked when credentials change |
| DELETE | /api/accounts/:id | session | – | 204 | cascades emails + drafts |
| POST | /api/accounts/:id/sync | session | – | 200 `{synced,labeled,failed}` | rate-limited; 502 on IMAP failure; LLM outage degrades labels only |
| GET | /api/emails | session | `?accountId&label&cursor&limit≤100` | 200 `{items,nextCursor}` | metadata only: sender, subject, snippet, receivedAt, labelAuto, hasDraft |
| GET | /api/emails/:id | session | – | 200 `{…metadata}` | 404 NOT_FOUND; never includes a body field |
| GET | /api/drafts | session | `?status` | 200 `{items}` | joined with email sender/subject |
| GET | /api/drafts/:id | session | – | 200 `{id,emailId,body,status}` | |
| POST | /api/drafts/:id/approve | session | – | 200 `{status:"approved"}` | only pending→approved; otherwise 409 |
| POST | /api/drafts/:id/reject | session | – | 200 `{status:"rejected"}` | only pending→rejected; otherwise 409 |
| GET | /api/rules | session | – | 200 `{items}` | |
| POST | /api/rules | session | `{type,config}` | 201 `{id,…}` | discriminated-union validation; 422 on invalid |
| PATCH | /api/rules/:id | session | `{type?,config?}` | 200 `{…}` | type+config re-validated as a pair |
| DELETE | /api/rules/:id | session | – | 204 | |
| GET | /api/digest | session | – | 200 digest payload | computed on demand: label counts, VIP items, pending/approved drafts; no digest table |
| POST | /api/digest/run | session | – | 200 `{delivered:"telegram"\|"dashboard"}` | rate-limited; delivery per ADR-003 |
| POST | /api/cron/digest | bearer CRON_SECRET | – | 200 same as digest/run | Vercel cron target, daily schedule; wrong/missing bearer → 401 AUTH_REQUIRED |

## XSS-safe rendering (dashboard)

- Email subject/sender, snippets, rule values, and draft bodies are PLAIN TEXT rendered
  through React text interpolation (automatic escaping).
- `dangerouslySetInnerHTML` is banned repo-wide; no markdown/HTML renderer touches mail
  or draft content. Approved drafts are surfaced via copy-to-clipboard only — there is
  no send button and no send handler.
- Gate: `xss` (grep/AST test asserts zero occurrences in `app/` and `components/`).

## /health

`GET /health` → 200 `{"ok":true,"version":"…"}` always. No auth, no DB dependency, never
includes env values, tokens, or internal errors — liveness only.
