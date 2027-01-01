import type { ImapAccount, ImapSession } from "@/lib/imap/client";

// Deterministic fixture mailbox for route-level e2e tests. Three unseen
// messages: a VIP sender, a regular finance mail, and a bulk newsletter that
// the auto_archive rule short-circuits. Chunk is a bounded text-part chunk.
export const FIXTURE_MESSAGES = [
  { uid: 1, sender: "vip@example.com", subject: "board deck", receivedAt: 1700000001000 },
  { uid: 2, sender: "colleague@example.com", subject: "quarterly numbers", receivedAt: 1700000002000 },
  { uid: 3, sender: "bulk@example.com", subject: "please unsubscribe", receivedAt: 1700000003000 },
];

export const FIXTURE_CHUNK = "This is the text part preview of the email body.";

interface FixtureRuntime {
  uids: number[];
}

export const fixtureRuntime: FixtureRuntime = { uids: [1, 2, 3] };

export function makeSessionFixture(_account: ImapAccount): ImapSession {
  return {
    async connect() {},
    async examineInbox() {},
    async searchUnseenSince() {
      return fixtureRuntime.uids;
    },
    async fetchMeta(uids: number[]) {
      return FIXTURE_MESSAGES.filter((m) => uids.includes(m.uid)).map((m) => ({ ...m }));
    },
    async fetchTextChunk(_uid: number, maxBytes: number) {
      if (maxBytes > 2048) throw new Error("unbounded body fetch");
      return FIXTURE_CHUNK;
    },
    async logout() {},
  };
}
