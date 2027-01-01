import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClient, type LlmTransport } from "@/lib/llm/client";
import { ClassifyStepError, classifyUserPrompt, makeClassify } from "@/lib/llm/classify";
import { makeDraft } from "@/lib/llm/draft";
import { parseTriageInput, triageSchema } from "@/lib/llm/triage";

// Gate: classify — vocabulary coercion, malformed-JSON retry, ~2s abort budget.
interface RecordedCall {
  body: string;
}

function transportWith(responder: (attempt: number) => unknown) {
  const calls: RecordedCall[] = [];
  const transport: LlmTransport = vi.fn(async (_url, init) => {
    calls.push({ body: String(init.body) });
    const payload = responder(calls.length);
    return new Response(JSON.stringify({
      choices: [{ message: { content: typeof payload === "string" ? payload : JSON.stringify(payload) } }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { calls, transport };
}

const INPUT = { sender: "a@example.com", subject: "Invoice", snippet: "Your invoice is due" };

describe("classify", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends exactly one chat.completions payload and parses the label", async () => {
    const { calls, transport } = transportWith(() => ({ label: "finance", confidence: 0.8 }));
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const out = await classify(INPUT, ["finance", "personal"]);
    expect(out).toEqual({ label: "finance", confidence: 0.8 });
    expect(calls).toHaveLength(1);
    const parsed = JSON.parse(calls[0]!.body) as { model: string; messages: { role: string }[] };
    expect(parsed.model).toBe("m");
    expect(parsed.messages[0]!.role).toBe("system");
  });

  it("user prompt embeds the vocabulary and the triage fields only", async () => {
    const { transport } = transportWith(() => ({ label: "other", confidence: 0.1 }));
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await classify(INPUT, ["finance"]);
    const transportFn = transport as unknown as { mock: { calls: unknown[][] } };
    const init = transportFn.mock.calls[0]![1] as RequestInit;
    const parsed = JSON.parse(String(init.body)) as { messages: { content: string }[] };
    expect(parsed.messages[1]!.content).toBe(classifyUserPrompt(INPUT, ["finance"]));
  });

  it("coerces an out-of-vocabulary label to other with confidence 0", async () => {
    const { transport } = transportWith(() => ({ label: "invented-label", confidence: 0.99 }));
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const out = await classify(INPUT, ["finance", "personal"]);
    expect(out).toEqual({ label: "other", confidence: 0 });
  });

  it("retries once on malformed JSON, then succeeds", async () => {
    const { calls, transport } = transportWith((n) => (n === 1 ? "not json at all" : { label: "personal", confidence: 0.5 }));
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const out = await classify(INPUT, ["personal"]);
    expect(out.label).toBe("personal");
    expect(calls).toHaveLength(2);
  });

  it("fails the step after a second malformed response", async () => {
    const { transport } = transportWith(() => "still not json");
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await expect(classify(INPUT, ["finance"])).rejects.toBeInstanceOf(ClassifyStepError);
  });

  it("aborts a stalled transport at ~2s (no retry on timeout)", async () => {
    const transport: LlmTransport = vi.fn(() =>
      new Promise<Response>(() => undefined), // never resolves, ignores signal
    );
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const started = Date.now();
    await expect(classify(INPUT, ["finance"])).rejects.toBeInstanceOf(ClassifyStepError);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1500); // ~2s ± 500ms budget
    expect(elapsed).toBeLessThan(2500);
    expect(transport).toHaveBeenCalledTimes(1); // timeout must not trigger a retry
  });

  it("truncates a 300-char snippet to <= 280 before sending", async () => {
    const { transport } = transportWith(() => ({ label: "other", confidence: 0 }));
    const classify = makeClassify(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const long = { ...INPUT, snippet: "y".repeat(300) };
    await classify(long, ["finance"]);
    const transportFn = transport as unknown as { mock: { calls: unknown[][] } };
    const init = transportFn.mock.calls[0]![1] as RequestInit;
    const parsed = JSON.parse(String(init.body)) as { messages: { content: string }[] };
    const user = parsed.messages[1]!.content;
    const snippetLine = user.split("\n").find((l) => l.startsWith("Snippet: "))!;
    expect(snippetLine.slice("Snippet: ".length).length).toBe(280);
  });
});

describe("draft", () => {
  it("returns a validated body", async () => {
    const { transport } = transportWith(() => ({ body: "Thanks for your message." }));
    const draft = makeDraft(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    const out = await draft(INPUT);
    expect(out.body).toBe("Thanks for your message.");
  });

  it("rejects an empty body as a failed step", async () => {
    const { transport } = transportWith(() => ({ body: "" }));
    const draft = makeDraft(createLlmClient({
      baseUrl: "https://llm.test/v1", apiKey: "k", model: "m", transport,
    }));
    await expect(draft(INPUT)).rejects.toBeInstanceOf(Error);
  });
});

describe("triage strict guard", () => {
  it("accepts exactly sender/subject/snippet", () => {
    expect(parseTriageInput(INPUT)).toEqual(INPUT);
  });

  it("rejects payloads with extra keys (privacy seam)", () => {
    expect(() => triageSchema.parse({ ...INPUT, body: "full body text" })).toThrow();
    expect(() => parseTriageInput({ ...INPUT, uid: 42 })).toThrow();
  });
});
