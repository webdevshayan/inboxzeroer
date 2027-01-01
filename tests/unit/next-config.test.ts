import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

// Gate (MED-1): every route must carry nosniff / DENY / strict referrer
// headers, and X-Powered-By stays suppressed.
describe("next.config security headers", () => {
  it("applies the three security headers to all routes", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe("/:path*");
    expect(rules[0]!.headers).toEqual([
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ]);
  });

  it("keeps poweredByHeader disabled", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
