import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createAccount } from "@/app/api/accounts/route";
import { POST as syncRoute } from "@/app/api/accounts/[id]/sync/route";
import { GET as listEmails } from "@/app/api/emails/route";
import { GET as listDrafts } from "@/app/api/drafts/route";
import { POST as approve } from "@/app/api/drafts/[id]/approve/route";
import { POST as createRule } from "@/app/api/rules/route";
import { GET as getDigest } from "@/app/api/digest/route";
import { POST as cronDigest } from "@/app/api/cron/digest/route";
import { resetEnvCache } from "@/lib/env";
import { resetRateLimits } from "@/lib/ratelimit";
import { seedUser } from "@/lib/auth/users";
import {
  api,
  cookieFrom,
  CRON_SECRET,
  TEST_PASSWORD,
  ensureMigrated,
  loginSession,
  setupTestEnv,
} from "../helpers";

// Gate: dashboard + digest — e2e: seed account -> sync fixture -> classify
// (fake LLM) -> draft pending -> approve -> digest shows counts, VIP items and
// the approved draft; cron bearer gate; telegram vs fallback delivery.
setupTestEnv("dashboard");

const h = vi.hoisted(() => {
  const state = {
    classifyInputs: [] as unknown[],
    draftInputs: [] as unknown[],
    archivePattern: "unsubscribe",
    failConnect: false,
  };
  return { state };
});

vi.mock("@/lib/pipeline/wiring", async () => {
  const { ImapUnreachableError } = await import("@/lib/imap/client");
  const { makeSessionFixture } = await import("../fixtures/imap");
  return {
    checkImap: vi.fn(async () => {
      if (h.state.failConnect) throw new ImapUnreachableError();
    }),
    imapFactory: vi.fn(),
    defaultSyncDeps: vi.fn(() => ({
      imapFactory: makeSessionFixture,
      classify: async (input: unknown) => {
        h.state.classifyInputs.push(input);
        return { label: "finance", confidence: 0.9 };
      },
      draft: async (input: unknown) => {
        h.state.draftInputs.push(input);
        return { body: "Thanks, this is an approved-reply draft." };
      },
    })),
  };
});

let session = "";
let accountId = "";

beforeAll(async () => {
  await ensureMigrated();
  const uid = await seedUser((await import("@/lib/db/client")).getDb(), "admin", TEST_PASSWORD);
  session = await loginSession("admin", TEST_PASSWORD);
  const res = await createAccount(api("POST", "/api/accounts", {
    body: { imapHost: "imap.test", imapPort: 993, imapUser: "me@test", password: "app-password" },
    cookie: session,
  }));
  expect(res.status).toBe(201);
  accountId = ((await res.json()) as { id: string }).id;
  for (const [type, config] of [
    ["label", { name: "finance" }],
    ["vip_sender", { address: "vip@example.com" }],
    ["auto_archive", { pattern: h.state.archivePattern }],
  ] as const) {
    const ruleRes = await createRule(api("POST", "/api/rules", { body: { type, config }, cookie: session }));
    expect(ruleRes.status).toBe(201);
  }
});

beforeEach(() => {
  resetRateLimits();
  h.state.failConnect = false;
});

describe("e2e happy path", () => {
  it("sync -> classify -> draft pending -> approve -> digest", async () => {
    const syncRes = await syncRoute(api("POST", `/api/accounts/${accountId}/sync`, { cookie: session }),
      { params: Promise.resolve({ id: accountId }) });
    expect(syncRes.status).toBe(200);
    const counts = (await syncRes.json()) as { synced: number; labeled: number; failed: number };
    expect(counts).toEqual({ synced: 3, labeled: 3, failed: 0 });

    // privacy: only triage fields reached the LLM seam
    for (const input of h.state.classifyInputs) {
      expect(Object.keys(input as object).sort()).toEqual(["sender", "snippet", "subject"]);
    }
    expect(h.state.classifyInputs).toHaveLength(2); // archive hit skipped the LLM
    expect(h.state.draftInputs).toHaveLength(2);

    const emailsRes = await listEmails(api("GET", "/api/emails", { cookie: session }));
    const emailBody = (await emailsRes.json()) as { items: { labelAuto: string | null; sender: string; hasDraft: boolean }[] };
    const bySender = Object.fromEntries(emailBody.items.map((i) => [i.sender, i]));
    expect(bySender["bulk@example.com"]!.labelAuto).toBe("archive");
    expect(bySender["vip@example.com"]!.labelAuto).toBe("finance");
    expect(bySender["vip@example.com"]!.hasDraft).toBe(true);
    expect(emailBody.items.every((i) => !("body" in i))).toBe(true);

    const draftsRes = await listDrafts(api("GET", "/api/drafts?status=pending", { cookie: session }));
    const draftsBody = (await draftsRes.json()) as { items: { id: string }[] };
    expect(draftsBody.items).toHaveLength(2);
    const pendingId = draftsBody.items[0]!.id;

    const approveRes = await approve(api("POST", `/api/drafts/${pendingId}/approve`, { cookie: session }),
      { params: Promise.resolve({ id: pendingId }) });
    expect(((await approveRes.json()) as { status: string }).status).toBe("approved");

    const digestRes = await getDigest(api("GET", "/api/digest", { cookie: session }));
    const digest = (await digestRes.json()) as {
      labelCounts: Record<string, number>;
      vipItems: { sender: string }[];
      pendingDrafts: unknown[];
      approvedDrafts: { body: string }[];
    };
    expect(digest.labelCounts).toEqual({ finance: 2, archive: 1 });
    expect(digest.vipItems.map((v) => v.sender)).toEqual(["vip@example.com"]);
    expect(digest.pendingDrafts).toHaveLength(1);
    expect(digest.approvedDrafts).toHaveLength(1);
    expect(digest.approvedDrafts[0]!.body).toContain("approved-reply draft");
  });
});

describe("cron digest", () => {
  it("wrong or missing bearer -> 401 AUTH_REQUIRED", async () => {
    const missing = await cronDigest(api("POST", "/api/cron/digest"));
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { code: string }).code).toBe("AUTH_REQUIRED");
    const wrong = await cronDigest(api("POST", "/api/cron/digest", { bearer: "not-the-secret" }));
    expect(wrong.status).toBe(401);
  });

  it("correct bearer runs unthrottled and degrades to dashboard without a token", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await cronDigest(api("POST", "/api/cron/digest", { bearer: CRON_SECRET }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { delivered: string }).delivered).toBe("dashboard");
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0]![0])).toContain("digest:");
    logSpy.mockRestore();
  });

  it("with a token, exactly one Telegram sendMessage POST leaves the box", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }));
    resetEnvCache();
    process.env.TELEGRAM_BOT_TOKEN = "12345:fake-token";
    process.env.TELEGRAM_CHAT_ID = "@digest_test";
    try {
      const res = await cronDigest(api("POST", "/api/cron/digest", { bearer: CRON_SECRET }));
      expect(res.status).toBe(200);
      expect(((await res.json()) as { delivered: string }).delivered).toBe("telegram");
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toContain("api.telegram.org/bot12345:fake-token/sendMessage");
      const sent = JSON.parse(calls[0]!.body) as { chat_id: string; text: string };
      expect(sent.chat_id).toBe("@digest_test");
      expect(sent.text).toContain("VIP: vip@example.com");
      expect(sent.text).not.toContain("approved-reply draft"); // bodies never leave
    } finally {
      vi.unstubAllGlobals();
      delete process.env.TELEGRAM_BOT_TOKEN;
      delete process.env.TELEGRAM_CHAT_ID;
      resetEnvCache();
    }
  });
});

describe("vercel cron registration", () => {
  it("registers a daily schedule for /api/cron/digest", async () => {
    const { readFileSync } = await import("node:fs");
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    expect(vercel.crons).toHaveLength(1);
    expect(vercel.crons[0]!.path).toBe("/api/cron/digest");
    const fields = vercel.crons[0]!.schedule.split(" ");
    expect(fields).toHaveLength(5); // standard cron expression
    expect(fields[4]).toBe("*"); // every day of week -> daily
  });
});

void cookieFrom;
