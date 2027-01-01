import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Gate: nosend — no outbound email capability exists anywhere in the codebase.
// The human copies approved draft text out; there is no send code path.
// (Telegram sendMessage is a digest sink per ADR-003, not email, and is allowed.)
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(full);
  }
  return out;
}

const sourceFiles = [
  ...walk("src"),
  ...walk("scripts"),
  path.resolve("package.json"),
];

// Email-send symbols only: SMTP libraries, mail-sending functions, and the
// RESEND key (deliberately unwired in v1 per ADR-003).
const FORBIDDEN = [
  /nodemailer/i,
  /\bsmtp\b/i,
  /\bsendMail\b/,
  /\bsendEmail\b/,
  /\bsendgrid\b/i,
  /\bmailgun\b/i,
  /\bpostmark\b/i,
  /\bRESEND_API_KEY\b/,
  /smtps?:\/\//,
  /\bport 25\b/i,
  /\bport 587\b/i,
];

describe("nosend gate", () => {
  it("contains no SMTP/send-module or outbound-email symbol", () => {
    for (const file of sourceFiles) {
      const contents = readFileSync(file, "utf8");
      for (const pattern of FORBIDDEN) {
        expect(contents, `${file} matches forbidden email-send pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("drafts can only transition to approved/rejected — no send route exists", () => {
    const draftsRoutes = readFileSync("src/lib/drafts/service.ts", "utf8");
    expect(draftsRoutes).toContain('pending: ["approved", "rejected"]');
    expect(draftsRoutes).toContain('approved: []');
    expect(draftsRoutes).toContain('rejected: []');
  });
});
