import { getEnv } from "@/lib/env";
import { checkConnectivity } from "@/lib/imap/client";
import { imapflowSessionFactory } from "@/lib/imap/imapflow-session";
import type { ImapSessionFactory } from "@/lib/imap/client";
import { createLlmClient } from "@/lib/llm/client";
import { makeClassify } from "@/lib/llm/classify";
import { makeDraft } from "@/lib/llm/draft";
import type { SyncDeps } from "./sync";

// Production wiring of the seams (ADR-001). Tests replace this module with
// fakes via vi.mock, so route handlers stay unchanged.

export const imapFactory: ImapSessionFactory = imapflowSessionFactory;

export function checkImap(account: Parameters<typeof checkConnectivity>[1]): Promise<void> {
  return checkConnectivity(imapflowSessionFactory, account);
}

export function defaultSyncDeps(): SyncDeps {
  const env = getEnv();
  const llm = createLlmClient({
    baseUrl: env.llmBaseUrl,
    apiKey: env.llmApiKey,
    model: env.LLM_MODEL,
  });
  return {
    imapFactory: imapflowSessionFactory,
    classify: makeClassify(llm),
    draft: makeDraft(llm),
  };
}
