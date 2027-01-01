import { describe, expect, it } from "vitest";
import { extractSnippet } from "@/lib/mail/snippet";

describe("snippet extraction", () => {
  it("strips HTML tags and normalizes whitespace", () => {
    const out = extractSnippet("<html><body><p>Hello</p>   <b>world</b>\n\t again</body></html>");
    expect(out).toBe("Hello world again");
  });

  it("decodes common entities", () => {
    expect(extractSnippet("a &amp; b &lt;c&gt; &#39;d&#39; &nbsp;e")).toBe("a & b <c> 'd' e");
  });

  it("leaves plain text intact except whitespace normalization", () => {
    expect(extractSnippet("plain  text\nhere")).toBe("plain text here");
  });

  it("hard-truncates a 300-char excerpt to <= 280 characters (not rejected)", () => {
    const long = "x".repeat(300);
    const out = extractSnippet(long);
    expect(out.length).toBeLessThanOrEqual(280);
    expect(out.length).toBe(280);
    expect(out.startsWith("xxx")).toBe(true);
  });

  it("truncates on code points, not UTF-16 units", () => {
    const emoji = "😀".repeat(300); // 300 code points, 600 UTF-16 units
    const out = extractSnippet(emoji);
    expect(Array.from(out).length).toBe(280);
  });

  it("keeps an empty chunk empty", () => {
    expect(extractSnippet("")).toBe("");
  });
});
