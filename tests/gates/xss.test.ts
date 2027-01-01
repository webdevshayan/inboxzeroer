import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Gate: xss — dangerouslySetInnerHTML is banned repo-wide in app/components;
// mail and draft content renders as plain text through React interpolation.
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(full);
  }
  return out;
}

const appFiles = [...walk("src/app"), ...walk("src/components")];

/** Strip line comments so documentation can name the banned patterns. */
function codeOnly(contents: string): string {
  return contents
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("xss gate", () => {
  it("contains zero occurrences of dangerouslySetInnerHTML", () => {
    for (const file of appFiles) {
      const contents = codeOnly(readFileSync(file, "utf8"));
      expect(contents, `${file} uses dangerouslySetInnerHTML`).not.toContain("dangerouslySetInnerHTML");
      expect(contents, `${file} touches innerHTML`).not.toMatch(/\.innerHTML\s*=/);
    }
  });

  it("renders draft bodies as plain text via React interpolation only", () => {
    const review = codeOnly(readFileSync("src/components/draft-review.tsx", "utf8"));
    expect(review).toContain("{detail.body}"); // escaped text node, no renderer
    expect(review).not.toMatch(/marked|markdown|DOMPurify|rehype|remark/i);
    expect(review).not.toMatch(/\bsend\b/); // no send button/handler on drafts
  });

  it("email subjects, snippets and senders use text interpolation", () => {
    const list = readFileSync("src/components/email-list.tsx", "utf8");
    expect(list).toContain("{item.snippet}");
    expect(list).toContain("{item.subject}");
    expect(list).toContain("{item.sender}");
  });
});
