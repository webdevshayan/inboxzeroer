import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handle, json } from "@/lib/http";
import { ApiError } from "@/lib/http";

// Gate: nolog — no secret value ever appears in a log line or error response.
// Logging is metadata-only: the digest one-line summary and unhandled-error
// kind codes. Stack traces and payloads never reach logs or clients.
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("nolog gate", () => {
  it("console.* appears only in the two designed, metadata-only call sites", () => {
    const offenders: string[] = [];
    for (const file of walk("src")) {
      const contents = readFileSync(file, "utf8");
      if (/console\.(log|error|warn|info)/.test(contents)) {
        const allowed =
          file.endsWith("digest.ts") || // one-line count summary (ADR-003)
          file.endsWith("http.ts") || // unhandled_error kind code only
          file.endsWith("instrumentation.ts"); // boot env message (var names)
        if (!allowed) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("unhandled errors echo a generic envelope and never leak secrets or stacks", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const SECRET_VALUE = "sk-super-secret-do-not-leak";
    const res = await handle(async () => {
      throw new Error(`boom with ${SECRET_VALUE} and stackframes`);
    });
    const body = await res.text();
    expect(res.status).toBe(500);
    expect(body).not.toContain(SECRET_VALUE);
    expect(body).not.toContain("boom");
    expect(body).not.toMatch(/at\s+\w+/); // no stack frames in the response
    const logged = errSpy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    expect(logged).not.toContain(SECRET_VALUE); // secret values never reach logs
    expect(logged).not.toContain("boom"); // not even the message text
    expect(logged).not.toMatch(/at\s+\w+/); // no stack frames in logs either
    errSpy.mockRestore();
  });

  it("ApiError messages surface to the client but never secret values", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handle(async () => {
      throw new ApiError("NOT_FOUND", "unknown email");
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; code: string };
    expect(body).toEqual({ error: "unknown email", code: "NOT_FOUND" });
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    void json;
  });
});
