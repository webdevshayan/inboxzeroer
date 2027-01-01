import { describe, expect, it, vi } from "vitest";
import { createLlmClient, type LlmTransport } from "@/lib/llm/client";
import { CLASSIFY_SYSTEM, makeClassify } from "@/lib/llm/classify";
import { DRAFT_SYSTEM, makeDraft } from "@/lib/llm/draft";

// Gate: llm privacy — intercept the transport: the ONLY payload that ever
// leaves the box is {sender, subject, snippet<=280}; exact contract prompts;
// wire body carries nothing beyond model/messages/response_format.
setup();

function setup() {
  // no-op: env vars are set per-file by helpers in the other suites; here we
  // never touch process env because the transport is fully injected.
}

const INPUT = {
  sender: "alice@example.com",
  subject: "Invoice #42",
  snippet: "Please pay your invoice by Friday.",
};

interface CapturedRequest {
  body: Record<string, unknown>;
}

function interceptTransport(payload: unknown) {
  const captured: CapturedRequest[] = [];
  const transport: LlmTransport = vi.fn(async (_url, init) => {
    captured.push({ body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
    }), { status: 200 });
  });
  return { captured, transport };
}

describe("LLM privacy contract", () => {
  it("classify request carries exactly model/messages/response_format — no extra fields", async () => {
    const { captured, transport } = interceptTransport({ label: "finance", confidence: 0.9 });
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "openai/gpt-4o-mini", transport,
    }));
    await classify(INPUT, ["finance", "personal"]);
    expect(captured).toHaveLength(1);
    expect(Object.keys(captured[0]!.body).sort()).toEqual(["messages", "model", "response_format"]);
    expect(captured[0]!.body.model).toBe("openai/gpt-4o-mini");
  });

  it("the user prompt embeds exactly sender, subject, snippet — nothing else", async () => {
    const { captured, transport } = interceptTransport({ label: "other", confidence: 0 });
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await classify(INPUT, ["finance"]);
    const messages = captured[0]!.body.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(2);
    expect(messages[0]!.content).toBe(CLASSIFY_SYSTEM);
    const lines = messages[1]!.content.split("\n");
    expect(lines[0]).toBe("Vocabulary: finance, other");
    expect(lines[1]).toBe(`Sender: ${INPUT.sender}`);
    expect(lines[2]).toBe(`Subject: ${INPUT.subject}`);
    expect(lines[3]).toBe(`Snippet: ${INPUT.snippet}`);
    expect(lines).toHaveLength(4);
  });

  it("draft request exposes the same minimal surface", async () => {
    const { captured, transport } = interceptTransport({ body: "OK." });
    const draft = makeDraft(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await draft(INPUT);
    const messages = captured[0]!.body.messages as { role: string; content: string }[];
    expect(messages[0]!.content).toBe(DRAFT_SYSTEM);
    expect(messages[1]!.content).toContain("Snippet: Please pay your invoice by Friday.");
    expect(messages[1]!.content).not.toContain("body"); // no full-body fields
  });

  it("a 300-char snippet is truncated to 280 before it reaches the transport", async () => {
    const { captured, transport } = interceptTransport({ label: "other", confidence: 0 });
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await classify({ ...INPUT, snippet: "z".repeat(300) }, ["finance"]);
    const messages = captured[0]!.body.messages as { content: string }[];
    const snippetLine = messages[1]!.content.split("\n").find((l) => l.startsWith("Snippet: "))!;
    expect(snippetLine.slice("Snippet: ".length)).toHaveLength(280);
  });
});
