"use client";

import { useEffect, useState } from "react";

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

async function fetchPendingDrafts(): Promise<DraftItem[]> {
  const res = await fetch("/api/drafts?status=pending");
  if (!res.ok) return [];
  const data = (await res.json()) as { items: DraftItem[] };
  return data.items;
}

// Draft bodies are PLAIN TEXT rendered via React interpolation only —
// automatic escaping, no dangerouslySetInnerHTML, no markdown/HTML renderer.
// There is no send button and no send handler: the human copies approved text out.
export default function DraftReview() {
  const [items, setItems] = useState<DraftItem[]>([]);
  const [detail, setDetail] = useState<DraftDetail | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchPendingDrafts().then((next) => {
      if (alive) setItems(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function open(id: string) {
    setCopied(false);
    const res = await fetch(`/api/drafts/${id}`);
    if (!res.ok) return;
    setDetail((await res.json()) as DraftDetail);
  }

  async function decide(id: string, action: "approve" | "reject") {
    const res = await fetch(`/api/drafts/${id}/${action}`, { method: "POST" });
    if (!res.ok) return;
    setDetail(null);
    void fetchPendingDrafts().then((next) => setItems(next));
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
      <ul className="space-y-2">
        {items.map((item) => (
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
      {detail && (
        <div className="rounded-lg bg-slate-900 p-4 text-sm">
          <div className="font-medium">{detail.sender}</div>
          <div className="mt-1">{detail.subject}</div>
          <pre className="mt-3 whitespace-pre-wrap font-sans text-slate-200">{detail.body}</pre>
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
