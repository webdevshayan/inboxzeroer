import { z } from "zod";

// Privacy contract (contracts/llm.md): the ONLY data that may leave the box to
// the LLM is sender + subject + snippet (<= 280 chars). The zod .strict() guard
// mirrors the TS type so extra keys cannot leak by accident.
export const SNIPPET_MAX = 280;

export interface TriageInput {
  sender: string;
  subject: string;
  snippet: string;
}

export const triageSchema = z
  .object({
    sender: z.string().min(1),
    subject: z.string(),
    snippet: z.string().max(SNIPPET_MAX),
  })
  .strict();

/** Throws when the payload carries anything beyond sender/subject/snippet. */
export function parseTriageInput(input: unknown): TriageInput {
  return triageSchema.parse(input);
}

/** Hard-truncate to SNIPPET_MAX chars (array-based to respect surrogate pairs). */
export function truncateSnippet(text: string): string {
  const chars = Array.from(text);
  return chars.length <= SNIPPET_MAX ? text : chars.slice(0, SNIPPET_MAX).join("");
}

/** Boundary guard: exact keys only, snippet truncated — never extra fields. */
export function sanitizeTriageInput(input: unknown): TriageInput {
  const raw = (input ?? {}) as Record<string, unknown>;
  return parseTriageInput({
    sender: typeof raw.sender === "string" ? raw.sender : "",
    subject: typeof raw.subject === "string" ? raw.subject : "",
    snippet: truncateSnippet(typeof raw.snippet === "string" ? raw.snippet : ""),
  });
}
