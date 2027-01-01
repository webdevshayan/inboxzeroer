import { z } from "zod";
import type { ChatMessage, LlmClient } from "./client";
import { sanitizeTriageInput, type TriageInput } from "./triage";

// Exact prompt text per contracts/llm.md.
export const CLASSIFY_SYSTEM =
  "You are an email triage engine. You receive one email's sender, subject and a short " +
  "snippet. Choose exactly one label from the provided vocabulary, or \"other\" if none fit. " +
  "Reply with JSON only: {\"label\": string, \"confidence\": number between 0 and 1}. " +
  "Never invent labels outside the vocabulary.";

export function classifyUserPrompt(input: TriageInput, labels: string[]): string {
  const vocab = [...new Set(labels)].filter((l) => l !== "other");
  return `Vocabulary: ${vocab.join(", ")}, other
Sender: ${input.sender}
Subject: ${input.subject}
Snippet: ${input.snippet}`;
}

export interface Classification {
  label: string;
  confidence: number;
}

export class ClassifyStepError extends Error {
  constructor() {
    super("classify step failed");
    this.name = "ClassifyStepError";
  }
}

function responseSchema(labels: string[]) {
  const unique = [...new Set(labels)].filter((l) => l !== "other");
  const vocab = ["other", ...unique] as [string, ...string[]];
  return z.object({
    label: z.enum(vocab),
    confidence: z.number().min(0).max(1),
  });
}

/** Out-of-vocabulary answers coerce to other/confidence 0 — never stored verbatim. */
function coerce(raw: Record<string, unknown>, labels: string[]): Classification {
  const parsed = responseSchema(labels).safeParse(raw);
  if (parsed.success) return parsed.data;
  return { label: "other", confidence: 0 };
}

export type ClassifyFn = (input: TriageInput, labels: string[]) => Promise<Classification>;

export function makeClassify(llm: LlmClient): ClassifyFn {
  return async (input, labels) => {
    const safe = sanitizeTriageInput(input); // exact keys + snippet <= 280
    const messages: ChatMessage[] = [
      { role: "system", content: CLASSIFY_SYSTEM },
      { role: "user", content: classifyUserPrompt(safe, labels) },
    ];
    let raw: Record<string, unknown>;
    try {
      raw = await llm.chatJson(messages, 2000);
    } catch {
      throw new ClassifyStepError();
    }
    return coerce(raw, labels);
  };
}
