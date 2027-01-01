"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, fetchJson } from "@/components/fetch-state";

interface DraftItem {
  id: string;
  emailId: string;
  status: string;
  sender: string;
  subject: string;
}

interface DraftDetail extends DraftItem {
  body: string;
}

type ListState = { phase: "loading" } | { phase: "ready"; items: DraftItem[] } | { phase: "error" };
const LOADING: ListState = { phase: "loading" };

type DraftResult = { ok: true; items: DraftItem[] } | { ok: false };

/** Fetch pending drafts; failures are returned, not thrown. */
async function requestPendingDrafts(): Promise<DraftResult> {
  try {
    const data = await fetchJson<{ items: DraftItem[] }>("/api/drafts?status=pending");
    return { ok: true, items: data.items };
  } catch {
    return { ok: false };
  }
}

function toState(result: DraftResult): ListState {
  return result.ok ? { phase: "ready", items: result.items } : { phase: "error" };
}

// Draft bodies are PLAIN TEXT rendered via React interpolation only —
// automatic escaping, no dangerouslySetInnerHTML, no markdown/HTML renderer.
// There is no send button and no send handler: the human copies approved text out.
export default function DraftReview() {
  const [state, setState] = useState<ListState>(LOADING);
  const [detail, setDetail] = useState<DraftDetail | null>(null);
  const [copied, setCopied] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(() => {
    void requestPendingDrafts().then((result) => setState(toState(result)));
  }, []);

  useEffect(() => {
    // Outcome state lands inside the .then boundary only (no synchronous
    // setState in the effect body — react-hooks/set-state-in-effect).
    void requestPendingDrafts().then((result) => setState(toState(result)));
  }, []);

  async function open(id: string) {
    setCopied(false);
    setDetailError(null);
    setActionError(null);
    try {
      setDetail(await fetchJson<DraftDetail>(`/api/drafts/${id}`));
    } catch {
      setDetailError("Couldn't open that draft — the request failed.");
    }
  }

  async function decide(id: string, action: "approve" | "reject") {
    setActionError(null);
    try {
      await fetchJson(`/api/drafts/${id}/${action}`, { method: "POST" });
      setDetail(null);
      load();
    } catch {
      setActionError("That action failed on the server — try again.");
    }
  }

  async function copyBody() {
    if (!detail) return;
    await navigator.clipboard.writeText(detail.body);
    setCopied(true);
  }

  return (
    <section className="space-y-3">
      <p className="text-xs text-slate-500">
        Drafts are never sent. Approve, then copy the text into your mail client.
      </p>
      {state.phase === "error" && (
        <ErrorBanner
          message="Couldn't load drafts — the server request failed."
          onRetry={() => {
            setState(LOADING);
            load();
          }}
        />
      )}
      {state.phase === "ready" && state.items.length === 0 && !detail && (
        <p className="text-sm text-slate-400">No pending drafts.</p>
      )}
      <ul className="space-y-2">
        {state.phase === "ready" &&
          state.items.map((item) => (
            <li key={item.id} className="rounded-lg bg-slate-900 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.sender}</span>
                <button onClick={() => void open(item.id)} className="text-sky-400 hover:underline">
                  Review
                </button>
              </div>
              <div className="mt-1">{item.subject}</div>
            </li>
          ))}
      </ul>
      {detailError && <p role="alert" className="text-sm text-red-300">{detailError}</p>}
      {detail && (
        <div className="rounded-lg bg-slate-900 p-4 text-sm">
          <div className="font-medium">{detail.sender}</div>
          <div className="mt-1">{detail.subject}</div>
          <pre className="mt-3 whitespace-pre-wrap font-sans text-slate-200">{detail.body}</pre>
          {actionError && <p role="alert" className="mt-2 text-red-300">{actionError}</p>}
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => void decide(detail.id, "approve")}
              className="rounded-md bg-emerald-700 px-3 py-1.5 hover:bg-emerald-600"
            >
              Approve
            </button>
            <button
              onClick={() => void decide(detail.id, "reject")}
              className="rounded-md bg-red-800 px-3 py-1.5 hover:bg-red-700"
            >
              Reject
            </button>
            <button onClick={() => void copyBody()} className="rounded-md bg-slate-700 px-3 py-1.5">
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
