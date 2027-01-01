import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

// Gate (MED-1): every route must carry nosniff / DENY / strict referrer /
// permissions headers, and X-Powered-By stays suppressed.
describe("next.config security headers", () => {
  it("applies the four security headers to all routes", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe("/:path*");
    expect(rules[0]!.headers).toEqual([
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ]);
  });

  it("keeps poweredByHeader disabled", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

// Gate (LOW-3): auth-gated self-hosted tool — every crawler is disallowed.
describe("robots", () => {
  it("disallows every user agent on every route", async () => {
    const { default: robots } = await import("../../src/app/robots");
    expect(robots()).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
  });
});
