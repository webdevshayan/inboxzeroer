// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EmailList from "@/components/email-list";
import DraftReview from "@/components/draft-review";
import DigestView from "@/components/digest-view";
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
