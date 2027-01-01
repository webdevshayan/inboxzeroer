# LLM Contract — privacy, prompts, hallucination guard

Provider abstraction: ADR-001. Wire protocol: OpenAI-compatible `chat.completions` with
JSON response format requested; base URL and key resolved from env at boot.

## Privacy contract (the core rule)

The ONLY data that may leave the box to the LLM is:

```ts
type TriageInput = { sender: string; subject: string; snippet: string }; // snippet ≤ 280 chars
```

- `snippet` is extracted at sync time from the text part: HTML-stripped,
  whitespace-normalized, hard-truncated to 280 characters. The full body exists only in
  imapflow fetch memory during extraction and is then discarded — never persisted,
  never re-read, never re-fetched.
- Client signatures accept ONLY `TriageInput`:
  `classify(input: TriageInput, labels: string[]): Promise<Classification>`
  `draft(input: TriageInput): Promise<{ body: string }>`
- A runtime zod guard (`.strict()`) mirrors the type: a payload with extra keys is
  rejected, so fields cannot leak by accident.

Gates (npm test scripts from M0):
- `llm privacy`: a fake transport records the payload; assert keys === exactly
  `{sender, subject, snippet}` and snippet length ≤ 280 (truncation test with a
  300-char body excerpt).
- `sync privacy`: the pipeline passes only the extracted fields; the DB has no body
  column and a dump scan finds zero body substrings.

## Prompts (exact text the builder ships)

### classify — system
`You are an email triage engine. You receive one email's sender, subject and a short
snippet. Choose exactly one label from the provided vocabulary, or "other" if none fit.
Reply with JSON only: {"label": string, "confidence": number between 0 and 1}.
Never invent labels outside the vocabulary.`

### classify — user
`Vocabulary: {labels joined ", "}, other
Sender: {sender}
Subject: {subject}
Snippet: {snippet}`

### draft — system
`You are an email reply assistant. Given the sender, subject and snippet of one email,
write a short professional reply body in plain text. Reply with JSON only:
{"body": string}. Keep the body under 150 words.`

### draft — user
`Sender: {sender}
Subject: {subject}
Snippet: {snippet}`

- Model: `LLM_MODEL` env; default `openai/gpt-4o-mini` (a valid OpenRouter id).
- Timeouts: classify 2s/email, draft 8s (AbortController). One retry on transport or
  parse failure; after that the step is marked failed for that email.

## Hallucination guard (classification)

- Vocabulary = names of the user's `label` rules plus the literal `other`, built per
  user per run and injected into the prompt.
- Response parsed with `z.object({ label: z.enum([...labels, "other"]),
  confidence: z.number().min(0).max(1) })`.
- A label outside the vocabulary is coerced to `other` with confidence 0 — never stored
  verbatim, never added to the vocabulary.
- Unparseable JSON after the single retry → step failed: `label_auto` stays NULL and the
  email is retried on the next sync. Failed classifications never block the sync.
- The same guard applies to drafts minimally: the body must be a non-empty string of
  ≤4000 chars, otherwise the step failed and no draft row is written.
- LLM logs contain only metadata (email id, latency, outcome code) — never the payload,
  never the response body. Gate: `nolog`.

Gates: `classify` (vocabulary coercion, malformed-JSON retry, stalled-transport abort at
~2s, per-user 30/min budget), `llm privacy` (payload shape), `nosend` (no path exists
from a draft to any outbound channel).
