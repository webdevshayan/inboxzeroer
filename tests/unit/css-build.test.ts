import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwindPostcss from "@tailwindcss/postcss";

// Gate (HIGH-1): Tailwind must actually compile. Regression: with no
// postcss.config.* Next shipped the raw `@import "tailwindcss"` source chain
// (21,298 bytes, ZERO usable utility rules) and every page rendered unstyled.
// The right assertion is compilation evidence, not byte growth: the raw source
// contains no `.flex { display: flex }`-style rules at all, while the compiled
// output (minified ~11 KB in `next build`, ~13 KB raw here) contains dozens.
const ROOT = path.resolve(__dirname, "..", "..");

async function compileTailwind(): Promise<string> {
  const plugin = (tailwindPostcss as { default?: typeof tailwindPostcss }).default ?? tailwindPostcss;
  const from = path.join(ROOT, "src", "app", "globals.css");
  const css = readFileSync(from, "utf8");
  const result = await postcss([plugin]).process(css, { from });
  return result.css;
}

describe("tailwind compiles (postcss config present)", () => {
  it("postcss.config.mjs wires @tailwindcss/postcss", () => {
    const configPath = path.join(ROOT, "postcss.config.mjs");
    expect(existsSync(configPath)).toBe(true);
    expect(readFileSync(configPath, "utf8")).toContain("@tailwindcss/postcss");
  });

  it("globals.css compiles into real utility rules (not the raw source)", async () => {
    const css = await compileTailwind();
    // a representative utility actually used by the dashboard components
    expect(css).toMatch(/\.flex\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.text-sm[,{\s]/);
    // the unprocessed `@import "tailwindcss"` chain must not survive
    expect(css).not.toContain('@import "tailwindcss"');
    // compiled utility population: raw source had zero class rules with bodies
    const utilityRules = css.match(/\.[a-z][a-z0-9-]*\s*\{[^}]*\}/gi) ?? [];
    expect(utilityRules.length).toBeGreaterThanOrEqual(40);
    // sanity floor: non-empty, roughly the compiled size, not garbage
    expect(css.length).toBeGreaterThan(8_000);
    expect(css.length).toBeLessThan(100_000);
  });
});

describe("favicon asset", () => {
  it("src/app/favicon.ico exists with a valid ICO header", () => {
    const icoPath = path.join(ROOT, "src", "app", "favicon.ico");
    expect(existsSync(icoPath)).toBe(true);
    const header = readFileSync(icoPath).subarray(0, 4);
    expect([...header]).toEqual([0x00, 0x00, 0x01, 0x00]); // reserved=0, type=icon
  });
});
