import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

// AES-256-GCM envelope per ADR-002 / contracts/data.md:
//   v1:<iv_b64>:<ciphertext_b64>:<tag_b64>
// fresh 12-byte IV per write, 16-byte auth tag, AAD = <account_id>:<imap_user>
// so ciphertext cannot be replayed onto a different row.

const VERSION = "v1";

function aadFor(aad: string): Buffer {
  return Buffer.from(aad, "utf8");
}

export function sealSecret(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(aadFor(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), ciphertext.toString("base64"), tag.toString("base64")].join(":");
}

/** Fails closed: any tamper, wrong key, or AAD mismatch throws — never returns bytes. */
export function openSecret(key: Buffer, envelope: string, aad: string): string {
  const [version, ivB64, ctB64, tagB64] = envelope.split(":");
  if (version !== VERSION || !ivB64 || !ctB64 || !tagB64) {
    throw new Error("malformed sealed envelope");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"), {
    authTagLength: 16,
  });
  decipher.setAAD(aadFor(aad));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ctB64, "base64")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}

/** Per-account AAD binding exactly as documented in ADR-002: <account_id>:<imap_user>. */
export function accountAad(accountId: string, imapUser: string): string {
  return `${accountId}:${imapUser}`;
}
