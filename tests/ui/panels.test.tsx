// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EmailList from "@/components/email-list";
import DraftReview from "@/components/draft-review";
import DigestView from "@/components/digest-view";
import AccountManager from "@/components/account-manager";
import RuleManager from "@/components/rule-manager";
import { fetchJson } from "@/components/fetch-state";

// Gate (MED-2): fetch failures must render a visible error with retry —
// never the empty-inbox copy, and never a stuck "Loading…" state.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const EMAIL = {
  id: "e1",
  sender: "boss@example.com",
  subject: "Quarterly report",
  snippet: "see attached",
  receivedAt: 1_700_000_000_000,
  labelAuto: "finance",
  hasDraft: false,
};

describe("EmailList", () => {
  it("shows an error banner (not the empty copy) when the list request 500s", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    render(<EmailList />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load emails");
    expect(screen.queryByText("No emails yet.")).toBeNull();
    expect(screen.getByText("Retry")).toBeTruthy();
  });

  it("retry recovers when the server comes back", async () => {
    const failing = vi.fn(async () => new Response("boom", { status: 500 }));
    vi.stubGlobal("fetch", failing);
    render(<EmailList />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ items: [EMAIL] }), { status: 200 })));
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(screen.getByText("boss@example.com")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("empty inbox still renders the empty copy when the request succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ items: [] }), { status: 200 })));
    render(<EmailList />);
    await waitFor(() => expect(screen.getByText("No emails yet.")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("DraftReview", () => {
  it("shows an error banner (not 'No pending drafts') when drafts 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    render(<DraftReview />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load drafts");
    expect(screen.queryByText("No pending drafts.")).toBeNull();
  });

  it("a failed approve/reject action surfaces inline and keeps the detail open", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/api/drafts?status=pending")) {
        return new Response(JSON.stringify({ items: [{ ...EMAIL, id: "d1", emailId: "e1", status: "pending" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ...EMAIL, id: "d1", emailId: "e1", body: "draft text" }), { status: 200 });
    }));
    render(<DraftReview />);
    fireEvent.click(await screen.findByText("Review"));
    await screen.findByText("draft text");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    fireEvent.click(screen.getByText("Approve"));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((a) => a.textContent!.includes("failed on the server"))).toBe(true);
    expect(screen.getByText("draft text")).toBeTruthy(); // detail stays open
  });
});

describe("DigestView", () => {
  it("shows an error banner instead of hanging on 'Loading digest…' when digest 500s", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    render(<DigestView />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load the digest");
    expect(screen.queryByText("Loading digest…")).toBeNull();
  });

  it("a failed 'Run digest now' surfaces an error and keeps the digest on screen", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/api/digest/run")) return new Response("boom", { status: 500 });
      return new Response(JSON.stringify({
        generatedAt: 0,
        labelCounts: { finance: 1 },
        vipItems: [],
        pendingDrafts: [],
        approvedDrafts: [],
      }), { status: 200 });
    }));
    render(<DigestView />);
    await screen.findByText("Label counts");
    fireEvent.click(screen.getByText("Run digest now"));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((a) => a.textContent!.includes("run the digest"))).toBe(true);
    expect(screen.getByText("Label counts")).toBeTruthy();
  });
});

describe("fetchJson", () => {
  it("rejects instead of hanging forever when the response never arrives", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))); // never settles
    await expect(fetchJson("/api/hung", undefined, 50)).rejects.toThrow();
  });

  it("throws FetchHttpError with the status on non-2xx", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 502 })));
    await expect(fetchJson("/api/x")).rejects.toMatchObject({ name: "FetchHttpError", status: 502 });
  });
});

const ACCOUNT = {
  id: "a1",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapUser: "me@example.com",
  createdAt: 1,
};

describe("AccountManager (MED-3)", () => {
  it("shows a friendly inline error when the IMAP server is unreachable (502)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify([]), { status: 200 });
      return new Response(
        JSON.stringify({ error: "IMAP connect or auth failed", code: "IMAP_UNREACHABLE" }),
        { status: 502 },
      );
    }));
    render(<AccountManager />);
    await screen.findByText("No accounts connected yet.");
    fireEvent.change(screen.getByLabelText("IMAP host"), { target: { value: "imap.example.com" } });
    fireEvent.change(screen.getByLabelText("IMAP user"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pass" } });
    fireEvent.click(screen.getByText("Connect"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Couldn't reach that IMAP server"));
  });

  it("adds an account through POST /api/accounts and refreshes the list", async () => {
    let created = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) !== "/api/accounts") throw new Error(`unexpected fetch ${url}`);
      if ((init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify(created ? [ACCOUNT] : []), { status: 200 });
      }
      created = true;
      return new Response(JSON.stringify(ACCOUNT), { status: 201 });
    }));
    render(<AccountManager />);
    await screen.findByText("No accounts connected yet.");
    fireEvent.change(screen.getByLabelText("IMAP host"), { target: { value: "imap.example.com" } });
    fireEvent.change(screen.getByLabelText("IMAP user"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pass" } });
    fireEvent.click(screen.getByText("Connect"));
    await waitFor(() => expect(screen.getByText("me@example.com")).toBeTruthy());
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe(""); // form reset
  });
});

describe("RuleManager (MED-3)", () => {
  it("adds a rule, lists it, deletes it through /api/rules", async () => {
    let rules: { id: string; type: string; config: Record<string, string>; createdAt: number }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (u === "/api/rules" && method === "GET") {
        return new Response(JSON.stringify({ items: rules }), { status: 200 });
      }
      if (u === "/api/rules" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { type: string; config: Record<string, string> };
        const rule = { id: "r1", createdAt: 1, ...body };
        rules = [...rules, rule];
        return new Response(JSON.stringify(rule), { status: 201 });
      }
      if (u.startsWith("/api/rules/") && method === "DELETE") {
        rules = rules.filter((r) => u !== `/api/rules/${r.id}`);
        return new Response(null, { status: 204 });
      }
      throw new Error(`unexpected fetch ${method} ${u}`);
    }));
    render(<RuleManager />);
    await screen.findByText("No rules yet.");
    fireEvent.change(screen.getByLabelText("address"), { target: { value: "boss@example.com" } });
    fireEvent.click(screen.getByText("Add rule"));
    await screen.findByText("VIP sender: boss@example.com");
    fireEvent.click(screen.getByLabelText("Delete rule VIP sender: boss@example.com"));
    await waitFor(() => expect(screen.getByText("No rules yet.")).toBeTruthy());
  });

  it("blocks an empty config field client-side instead of a doomed request", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      throw new Error("no request should be made for an empty field");
    }));
    render(<RuleManager />);
    await screen.findByText("No rules yet.");
    fireEvent.click(screen.getByText("Add rule"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("required");
    expect(screen.queryByText("Add rule")).toBeTruthy(); // form still present
  });
});
