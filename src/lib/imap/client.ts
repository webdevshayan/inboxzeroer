// IMAP seam (read-only surface). The sync pipeline depends on this interface —
// tests inject fixture sessions; production uses imapflow (imapflow-session.ts).
// There is deliberately NO method that mutates mailbox state (no STORE, no flags).

export interface ImapAccount {
  imapHost: string;
  imapPort: number;
  imapUser: string;
  password: string;
}

export interface ImapMessageMeta {
  uid: number;
  sender: string;
  subject: string;
  receivedAt: number; // epoch ms (IMAP INTERNALDATE)
}

export interface ImapSession {
  /** Opens the connection; resolves once authenticated. */
  connect(): Promise<void>;
  /** EXAMINE (read-only select) of INBOX — never SELECT/STORE. */
  examineInbox(): Promise<void>;
  /** UID SEARCH UNSEEN SINCE <date>. */
  searchUnseenSince(since: Date): Promise<number[]>;
  /** ENVELOPE + INTERNALDATE only — body never downloaded here. */
  fetchMeta(uids: number[]): Promise<ImapMessageMeta[]>;
  /** Bounded in-memory chunk of the first text part; full body never fetched. */
  fetchTextChunk(uid: number, maxBytes: number): Promise<string>;
  logout(): Promise<void>;
}

export type ImapSessionFactory = (account: ImapAccount) => ImapSession;

export class ImapUnreachableError extends Error {
  constructor(message = "IMAP connect or auth failed") {
    super(message);
    this.name = "ImapUnreachableError";
  }
}

/** Check-first gate: connectivity+auth probe used before persisting an account. */
export async function checkConnectivity(
  factory: ImapSessionFactory,
  account: ImapAccount,
): Promise<void> {
  const session = factory(account);
  try {
    await session.connect();
    await session.examineInbox();
    await session.logout();
  } catch {
    throw new ImapUnreachableError();
  }
}
