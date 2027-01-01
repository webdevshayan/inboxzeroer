import { describe, expect, it } from "vitest";
import { accountAad, openSecret, sealSecret } from "@/lib/crypto/sealed";

// Gate: crypto — ADR-002 envelope semantics on a fixed 32-byte key.
const key = Buffer.alloc(32, 7);

describe("AES-256-GCM sealing", () => {
  it("round-trips encrypt -> decrypt to the plaintext", () => {
    const sealed = sealSecret(key, "imap-app-password", "acc1:user@example.com");
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(openSecret(key, sealed, "acc1:user@example.com")).toBe("imap-app-password");
  });

  it("envelope has the v1:iv:ct:tag shape with a fresh 12-byte IV", () => {
    const sealed = sealSecret(key, "pw", "aad");
    const [version, iv, ct, tag] = sealed.split(":");
    expect(version).toBe("v1");
    expect(Buffer.from(iv!, "base64")).toHaveLength(12);
    expect(Buffer.from(tag!, "base64")).toHaveLength(16);
    expect(Buffer.from(ct!, "base64").length).toBeGreaterThan(0);
  });

  it("encrypting the same plaintext twice yields different ciphertexts (random IV)", () => {
    const a = sealSecret(key, "same-password", "aad");
    const b = sealSecret(key, "same-password", "aad");
    expect(a).not.toBe(b);
  });

  it("fails closed with a wrong key (throws, never returns bytes)", () => {
    const sealed = sealSecret(key, "pw", "aad");
    const wrong = Buffer.alloc(32, 9);
    expect(() => openSecret(wrong, sealed, "aad")).toThrow();
  });

  it("fails closed when the AAD binding does not match (transplanted ciphertext)", () => {
    const sealed = sealSecret(key, "pw", accountAad("account-1", "user@example.com"));
    expect(() =>
      openSecret(key, sealed, accountAad("account-2", "user@example.com")),
    ).toThrow();
  });

  it("fails closed on a tampered ciphertext body", () => {
    const sealed = sealSecret(key, "pw", "aad");
    const [v, iv, ct, tag] = sealed.split(":");
    const tampered = Buffer.from(ct!, "base64");
    tampered[0] = (tampered[0]! + 1) % 256;
    expect(() => openSecret(key, `${v}:${iv}:${tampered.toString("base64")}:${tag}`, "aad"))
      .toThrow();
  });

  it("rejects malformed envelopes", () => {
    expect(() => openSecret(key, "v9:a:b", "aad")).toThrow(/malformed/);
    expect(() => openSecret(key, "nonsense", "aad")).toThrow(/malformed/);
  });
});
