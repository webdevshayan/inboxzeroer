import { ImapFlow } from "imapflow";
import type {
  ImapAccount,
  ImapMessageMeta,
  ImapSession,
  ImapSessionFactory,
} from "./client";
import { ImapUnreachableError } from "./client";

const CONNECT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 30_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new ImapUnreachableError()), ms).unref?.(),
    ),
  ]);
}

function firstAddress(envelope: { from?: { address?: string }[] } | undefined): string {
  return envelope?.from?.[0]?.address ?? "";
}

interface StructureNode {
  part?: string;
  type?: string;
  childNodes?: StructureNode[];
}

/** First text/plain part, falling back to text/html — id only, no content. */
function findTextPart(node: StructureNode | undefined): string | undefined {
  if (!node) return undefined;
  const stack = [node];
  let htmlPart: string | undefined;
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.type === "text/plain" && cur.part) return cur.part;
    if (cur.type === "text/html" && cur.part && !htmlPart) htmlPart = cur.part;
    for (const child of cur.childNodes ?? []) stack.push(child);
  }
  return htmlPart;
}

class ImapflowSession implements ImapSession {
  private client: ImapFlow;
  private lock: Awaited<ReturnType<ImapFlow["getMailboxLock"]>> | null = null;
  // text part ids remembered from the metadata fetch (structure only, no content)
  private textParts = new Map<number, string>();

  constructor(account: ImapAccount) {
    this.client = new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: account.imapPort === 993,
      auth: { user: account.imapUser, pass: account.password },
      logger: false,
      disableAutoIdle: true,
    });
  }

  connect(): Promise<void> {
    return withTimeout(this.client.connect(), CONNECT_TIMEOUT_MS);
  }

  async examineInbox(): Promise<void> {
    this.lock = await withTimeout(
      this.client.getMailboxLock("INBOX", { readOnly: true }),
      COMMAND_TIMEOUT_MS,
    );
  }

  async searchUnseenSince(since: Date): Promise<number[]> {
    const result = await this.client.search({ seen: false, since }, { uid: true });
    return Array.isArray(result) ? result : [];
  }

  async fetchMeta(uids: number[]): Promise<ImapMessageMeta[]> {
    const out: ImapMessageMeta[] = [];
    for await (const msg of this.client.fetch(uids, {
      uid: true,
      envelope: true,
      internalDate: true,
      bodyStructure: true,
    }, { uid: true })) {
      const part = findTextPart(msg.bodyStructure);
      if (part) this.textParts.set(msg.uid, part);
      out.push({
        uid: msg.uid,
        sender: firstAddress(msg.envelope),
        subject: msg.envelope?.subject ?? "",
        receivedAt: new Date(msg.internalDate ?? Date.now()).getTime(),
      });
    }
    return out;
  }

  async fetchTextChunk(uid: number, maxBytes: number): Promise<string> {
    const part = this.textParts.get(uid);
    if (!part) return "";
    const download = await this.client.download(String(uid), part, {
      uid: true,
      maxBytes,
      binary: true,
    });
    if (!download.content) return "";
    const chunks: Buffer[] = [];
    for await (const chunk of download.content) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  }

  async logout(): Promise<void> {
    this.textParts.clear();
    this.lock?.release();
    this.lock = null;
    try {
      this.client.close();
    } catch {
      // already closed — nothing to do
    }
  }
}

export const imapflowSessionFactory: ImapSessionFactory = (account) =>
  new ImapflowSession(account);
