import { beforeAll, describe, expect, it } from "vitest";
import { GET as listRules, POST as createRule } from "@/app/api/rules/route";
import { DELETE as deleteRule } from "@/app/api/rules/[id]/route";
import { seedUser } from "@/lib/auth/users";
import { getDb } from "@/lib/db/client";
import { api, ensureMigrated, mintSession, setupTestEnv, TEST_PASSWORD } from "../helpers";

// Gate (MED-3): the Rules tab drives the existing /api/rules routes —
// lifecycle: empty -> add one of each type -> list -> delete -> empty.
setupTestEnv("rules-ui");

let session = "";

beforeAll(async () => {
  await ensureMigrated();
  const uid = await seedUser(getDb(), "admin", TEST_PASSWORD);
  session = await mintSession(uid);
});

describe("rules tab lifecycle via /api/rules", () => {
  it("starts empty and stays 200 (not an error the UI can't distinguish)", async () => {
    const empty = await listRules(api("GET", "/api/rules", { cookie: session }));
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as { items: unknown[] }).items).toEqual([]);
  });

  it("adds one of each rule type the form offers, lists them back", async () => {
    const created: { id: string }[] = [];
    for (const body of [
      { type: "vip_sender", config: { address: "Boss@Example.com" } },
      { type: "auto_archive", config: { pattern: "unsubscribe" } },
      { type: "label", config: { name: "finance" } },
    ]) {
      const res = await createRule(api("POST", "/api/rules", { body, cookie: session }));
      expect(res.status).toBe(201);
      created.push((await res.json()) as { id: string });
    }
    const listed = await listRules(api("GET", "/api/rules", { cookie: session }));
    const body = (await listed.json()) as {
      items: { id: string; type: string; config: Record<string, string> }[];
    };
    expect(body.items).toHaveLength(3);
    const byType = Object.fromEntries(body.items.map((r) => [r.type, r]));
    // GET responses carry the discriminated union: {type, ...config}
    expect(byType["vip_sender"]!.config).toEqual({ type: "vip_sender", address: "boss@example.com" });
    expect(byType["auto_archive"]!.config).toEqual({ type: "auto_archive", pattern: "unsubscribe" });
    expect(byType["label"]!.config).toEqual({ type: "label", name: "finance" });
    expect(created).toHaveLength(3);
  });

  it("deletes a rule the way the tab does (204, then gone from the list)", async () => {
    const res = await createRule(api("POST", "/api/rules", {
      body: { type: "auto_archive", config: { pattern: "temporary" } },
      cookie: session,
    }));
    const { id } = (await res.json()) as { id: string };
    const del = await deleteRule(api("DELETE", `/api/rules/${id}`, { cookie: session }), {
      params: Promise.resolve({ id }),
    });
    expect(del.status).toBe(204);
    const after = await listRules(api("GET", "/api/rules", { cookie: session }));
    const items = ((await after.json()) as { items: { id: string }[] }).items;
    expect(items.some((r) => r.id === id)).toBe(false);
  });

  it("a stale row (unknown id) deletes as 404 — the UI surfaces an inline error", async () => {
    const missing = crypto.randomUUID();
    const del = await deleteRule(api("DELETE", `/api/rules/${missing}`, { cookie: session }), {
      params: Promise.resolve({ id: missing }),
    });
    expect(del.status).toBe(404);
    expect(((await del.json()) as { code: string }).code).toBe("NOT_FOUND");
  });

  it("a config the form must not send (invalid email) is a 422", async () => {
    const bad = await createRule(api("POST", "/api/rules", {
      body: { type: "vip_sender", config: { address: "not-an-email" } },
      cookie: session,
    }));
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { code: string }).code).toBe("VALIDATION_FAILED");
  });

  it("unauthenticated tab load is 401 (banner, not empty list)", async () => {
    const res = await listRules(api("GET", "/api/rules"));
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe("AUTH_REQUIRED");
  });
});
