"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorBanner, fetchJson } from "@/components/fetch-state";

interface EmailItem {
  id: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: number;
  labelAuto: string | null;
  hasDraft: boolean;
}

type ListState = { phase: "loading" } | { phase: "ready"; items: EmailItem[] } | { phase: "error" };
const LOADING: ListState = { phase: "loading" };

type EmailResult = { ok: true; items: EmailItem[] } | { ok: false };

/** Fetch the list for a label filter; failures are returned, not thrown. */
async function requestEmails(forLabel: string): Promise<EmailResult> {
  try {
    const qs = forLabel ? `?label=${encodeURIComponent(forLabel)}` : "";
    const data = await fetchJson<{ items: EmailItem[] }>(`/api/emails${qs}`);
    return { ok: true, items: data.items };
  } catch {
    return { ok: false };
  }
}

function toState(result: EmailResult): ListState {
  return result.ok ? { phase: "ready", items: result.items } : { phase: "error" };
}

// All mail content renders through React text interpolation (plain text,
// automatic escaping) — no dangerouslySetInnerHTML anywhere (xss gate).
export default function EmailList() {
  const [state, setState] = useState<ListState>(LOADING);
  const [label, setLabel] = useState<string>("");
  const seq = useRef(0);

  const load = useCallback(() => {
    const ticket = ++seq.current; // only the latest request may write state
    void requestEmails(label).then((result) => {
      if (ticket === seq.current) setState(toState(result));
    });
  }, [label]);

  useEffect(() => {
    // Outcome state lands inside the .then boundary only (no synchronous
    // setState in the effect body — react-hooks/set-state-in-effect).
    const ticket = ++seq.current;
    void requestEmails(label).then((result) => {
      if (ticket === seq.current) setState(toState(result));
    });
  }, [label]);

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-400">Label:</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="all"
          className="w-40 rounded-md bg-slate-800 px-2 py-1 outline-none"
        />
        <button
          onClick={() => {
            setState(LOADING);
            load();
          }}
          className="rounded-md bg-sky-600 px-2 py-1 hover:bg-sky-500"
        >
          Refresh
        </button>
      </div>
      {state.phase === "error" && (
        <ErrorBanner
          message="Couldn't load emails — the server request failed."
          onRetry={() => {
            setState(LOADING);
            load();
          }}
        />
      )}
      {state.phase === "ready" && state.items.length === 0 && (
        <p className="text-sm text-slate-400">No emails yet.</p>
      )}
      <ul className="space-y-2">
        {state.phase === "ready" &&
          state.items.map((item) => (
            <li key={item.id} className="rounded-lg bg-slate-900 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.sender}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {item.labelAuto ?? "unclassified"}
                </span>
              </div>
              <div className="mt-1">{item.subject}</div>
              <div className="mt-1 text-slate-400">{item.snippet}</div>
              <div className="mt-1 text-xs text-slate-500">
                {new Date(item.receivedAt).toLocaleString()}
                {item.hasDraft ? " · has draft" : ""}
              </div>
            </li>
          ))}
      </ul>
    </section>
  );
}
