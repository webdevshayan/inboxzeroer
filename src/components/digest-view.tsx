"use client";

import { useEffect, useState } from "react";

interface DigestPayload {
  generatedAt: number;
  labelCounts: Record<string, number>;
  vipItems: { sender: string; subject: string; labelAuto: string | null }[];
  pendingDrafts: { id: string; sender: string; subject: string }[];
  approvedDrafts: { id: string; sender: string; subject: string }[];
}

async function fetchDigest(): Promise<DigestPayload | null> {
  const res = await fetch("/api/digest");
  if (!res.ok) return null;
  return (await res.json()) as DigestPayload;
}

// Digest view: label counts, VIP items (sender+subject only), draft counts.
// Plain-text rendering through React interpolation (xss gate).
export default function DigestView() {
  const [digest, setDigest] = useState<DigestPayload | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchDigest().then((next) => {
      if (alive) setDigest(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function runNow() {
    await fetch("/api/digest/run", { method: "POST" });
    setDigest(await fetchDigest());
  }

  if (!digest) return <p className="text-sm text-slate-400">Loading digest…</p>;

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
