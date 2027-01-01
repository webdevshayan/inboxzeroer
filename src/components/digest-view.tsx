"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, fetchJson } from "@/components/fetch-state";

interface DigestPayload {
  generatedAt: number;
  labelCounts: Record<string, number>;
  vipItems: { sender: string; subject: string; labelAuto: string | null }[];
  pendingDrafts: { id: string; sender: string; subject: string }[];
  approvedDrafts: { id: string; sender: string; subject: string }[];
}

type DigestState =
  | { phase: "loading" }
  | { phase: "ready"; digest: DigestPayload }
  | { phase: "error" };

type DigestResult = { ok: true; digest: DigestPayload } | { ok: false };

/** Fetch the digest; failures are returned, not thrown. */
async function requestDigest(): Promise<DigestResult> {
  try {
    return { ok: true, digest: await fetchJson<DigestPayload>("/api/digest") };
  } catch {
    return { ok: false };
  }
}

function toState(result: DigestResult): DigestState {
  return result.ok ? { phase: "ready", digest: result.digest } : { phase: "error" };
}

// Digest view: label counts, VIP items (sender+subject only), draft counts.
// Plain-text rendering through React interpolation (xss gate). Fetch failures
// surface as an error with retry — "Loading digest…" can never hang forever.
export default function DigestView() {
  const [state, setState] = useState<DigestState>({ phase: "loading" });
  const [runError, setRunError] = useState(false);

  const load = useCallback(() => {
    void requestDigest().then((result) => setState(toState(result)));
  }, []);

  useEffect(() => {
    // Outcome state lands inside the .then boundary only (no synchronous
    // setState in the effect body — react-hooks/set-state-in-effect).
    void requestDigest().then((result) => setState(toState(result)));
  }, [load]);

  async function runNow() {
    setRunError(false);
    try {
      await fetchJson("/api/digest/run", { method: "POST" });
      load();
    } catch {
      setRunError(true); // keep the currently loaded digest on screen
    }
  }

  if (state.phase === "loading") return <p className="text-sm text-slate-400">Loading digest…</p>;

  if (state.phase === "error") {
    return (
      <ErrorBanner
        message="Couldn't load the digest — the server request failed."
        onRetry={() => {
          setState({ phase: "loading" });
          load();
        }}
      />
    );
  }

  const { digest } = state;
  return (
    <section className="space-y-4 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-slate-400">
          {new Date(digest.generatedAt).toLocaleString()}
        </span>
        <button onClick={() => void runNow()} className="rounded-md bg-sky-600 px-3 py-1.5">
          Run digest now
        </button>
      </div>
      {runError && (
        <p role="alert" className="text-sm text-red-300">
          Couldn&apos;t run the digest — the server request failed. Try again.
        </p>
      )}
      <div className="rounded-lg bg-slate-900 p-4">
        <h2 className="mb-2 font-medium">Label counts</h2>
        <ul>
          {Object.entries(digest.labelCounts).map(([label, count]) => (
            <li key={label} className="flex justify-between">
              <span>{label}</span>
              <span>{count}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-lg bg-slate-900 p-4">
        <h2 className="mb-2 font-medium">VIP senders</h2>
        {digest.vipItems.length === 0 && <p className="text-slate-400">None.</p>}
        <ul className="space-y-1">
          {digest.vipItems.map((item, i) => (
            <li key={i}>
              {item.sender} — {item.subject}
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-lg bg-slate-900 p-4">
        <h2 className="mb-2 font-medium">Drafts</h2>
        <p>Pending: {digest.pendingDrafts.length}</p>
        <p>Approved (24h): {digest.approvedDrafts.length}</p>
      </div>
    </section>
  );
}
