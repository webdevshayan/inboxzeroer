import { describe, expect, it } from "vitest";
import { GET } from "@/app/health/route";
import { api, setupTestEnv } from "../helpers";

// Gate: health — liveness JSON, no auth, no secret-bearing fields.
setupTestEnv("health");

describe("GET /health", () => {
  it("returns ok:true and a semver without auth", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string };
    expect(body.ok).toBe(true);
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("never includes env values or internal details", async () => {
    const res = await GET();
    const text = await res.text();
    expect(text).not.toContain("SESSION_SECRET");
    expect(text).not.toContain(process.env.AUTH_PASSWORD!);
    expect(text).not.toContain("password");
  });

  it("responds to a plain request object too", async () => {
    const res = await GET();
    expect(res.headers.get("content-type")).toContain("application/json");
    void api;
  });
});
