"use client";

import { useEffect, useState } from "react";

interface EmailItem {
  id: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: number;
  labelAuto: string | null;
  hasDraft: boolean;
}

// All mail content renders through React text interpolation (plain text,
// automatic escaping) — no dangerouslySetInnerHTML anywhere (xss gate).
async function fetchEmails(label: string): Promise<EmailItem[]> {
  const qs = label ? `?label=${encodeURIComponent(label)}` : "";
  const res = await fetch(`/api/emails${qs}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { items: EmailItem[] };
  return data.items;
}

export default function EmailList() {
  const [items, setItems] = useState<EmailItem[]>([]);
  const [label, setLabel] = useState<string>("");

  useEffect(() => {
    let alive = true;
    void fetchEmails(label).then((next) => {
      if (alive) setItems(next);
    });
    return () => {
      alive = false;
    };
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
          onClick={() => void fetchEmails(label).then(setItems)}
          className="rounded-md bg-sky-600 px-2 py-1 hover:bg-sky-500"
        >
          Refresh
        </button>
      </div>
      {items.length === 0 && <p className="text-sm text-slate-400">No emails yet.</p>}
      <ul className="space-y-2">
        {items.map((item) => (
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
