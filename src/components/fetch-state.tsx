"use client";

// Shared fetch plumbing for dashboard panels (QA MED-2): list/digest fetches
// must fail VISIBLY with a retry affordance and a hard timeout — a hung
// request or a 500 must never render as an "empty inbox".

export class FetchHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "FetchHttpError";
    this.status = status;
  }
}

/** JSON fetch with a hard timeout; throws on non-2xx or on a hung response. */
export async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
  // Belt and braces: a transport that ignores the abort signal must still fail
  // fast, or "Loading…" would hang forever (the exact MED-2 regression).
  const deadline = new Promise<never>((_, reject) => {
    const deadlineTimer = setTimeout(
      () => reject(new Error(`request timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    deadlineTimer.unref?.();
  });
  try {
    const work = (async () => {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (!res.ok) throw new FetchHttpError(res.status);
      if (res.status === 204) return undefined as T; // no content to parse
      return (await res.json()) as T;
    })();
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(abortTimer);
  }
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-lg bg-red-950 p-3 text-sm">
      <p className="text-red-200">{message}</p>
      <button
        onClick={onRetry}
        className="mt-2 rounded-md bg-red-800 px-3 py-1.5 hover:bg-red-700"
      >
        Retry
      </button>
    </div>
  );
}
