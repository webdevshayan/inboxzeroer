import { z } from "zod";
import type { ChatMessage, LlmClient } from "./client";
import { sanitizeTriageInput, type TriageInput } from "./triage";

// Exact prompt text per contracts/llm.md.
export const DRAFT_SYSTEM =
  "You are an email reply assistant. Given the sender, subject and snippet of one email, " +
  "write a short professional reply body in plain text. Reply with JSON only: " +
  "{\"body\": string}. Keep the body under 150 words.";

export function draftUserPrompt(input: TriageInput): string {
  return `Sender: ${input.sender}
Subject: ${input.subject}
Snippet: ${input.snippet}`;
}

export class DraftStepError extends Error {
  constructor() {
    super("draft step failed");
    this.name = "DraftStepError";
  }
}

const bodySchema = z.string().min(1).max(4000);

export type DraftFn = (input: TriageInput) => Promise<{ body: string }>;

export function makeDraft(llm: LlmClient): DraftFn {
  return async (input) => {
    const safe = sanitizeTriageInput(input); // exact keys + snippet <= 280
    const messages: ChatMessage[] = [
      { role: "system", content: DRAFT_SYSTEM },
      { role: "user", content: draftUserPrompt(safe) },
    ];
    let raw: Record<string, unknown>;
    try {
      raw = await llm.chatJson(messages, 8000);
    } catch {
      throw new DraftStepError();
    }
    const parsed = bodySchema.safeParse(raw.body);
    if (!parsed.success) throw new DraftStepError();
    return { body: parsed.data };
  };
}
