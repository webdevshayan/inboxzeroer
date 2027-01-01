import { ApiError } from "@/lib/http";

// OpenAI-compatible chat.completions client (ADR-001). Base URL and key are
// resolved from env at boot; the transport is injectable so tests can record
// payloads (llm privacy gate) without network access.
export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

export type LlmTransport = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export interface LlmClient {
  chatJson(messages: ChatMessage[], timeoutMs: number): Promise<Record<string, unknown>>;
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  transport?: LlmTransport;
}

const llmError = () => new ApiError("LLM_ERROR", "LLM provider failure");

/** Timeout exhaustion must NOT be retried — the per-email budget stays 2s/8s. */
export class LlmTimeoutError extends ApiError {
  constructor() {
    super("LLM_ERROR", "LLM provider timeout");
    this.name = "LlmTimeoutError";
  }
}

function fetchTransport(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

/** Parses the OpenAI-compatible envelope: JSON content inside choices[0]. */
async function parseChatContent(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw llmError();
  return JSON.parse(content) as Record<string, unknown>;
}

async function requestOnce(
  cfg: LlmConfig,
  messages: ChatMessage[],
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await (cfg.transport ?? fetchTransport)(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        response_format: { type: "json_object" },
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw llmError();
    return await parseChatContent(res);
  } catch (err) {
    if (controller.signal.aborted) throw new LlmTimeoutError();
    throw err; // genuine transport/parse failure — caller decides on retry
  } finally {
    clearTimeout(timer);
  }
}

function withDeadline<T>(p: Promise<T>, timeoutMs: number): Promise<T> {
  // Belt and braces: even a transport that ignores the abort signal fails fast.
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new LlmTimeoutError()), timeoutMs).unref?.(),
    ),
  ]);
}

export function createLlmClient(cfg: LlmConfig): LlmClient {
  return {
    async chatJson(messages, timeoutMs) {
      // One retry on transport or parse failure — never on timeout (llm.md).
      try {
        return await withDeadline(requestOnce(cfg, messages, timeoutMs), timeoutMs);
      } catch (err) {
        if (err instanceof LlmTimeoutError) throw err;
      }
      try {
        return await withDeadline(requestOnce(cfg, messages, timeoutMs), timeoutMs);
      } catch (err) {
        throw err instanceof LlmTimeoutError ? err : llmError();
      }
    },
  };
}
