"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, FetchHttpError, fetchJson } from "@/components/fetch-state";

interface AccountView {
  id: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  createdAt: number;
}

type ListState =
  | { phase: "loading" }
  | { phase: "ready"; items: AccountView[] }
  | { phase: "error" };
const LOADING: ListState = { phase: "loading" };

type FormState = { imapHost: string; imapPort: string; imapUser: string; password: string };
const EMPTY_FORM: FormState = { imapHost: "", imapPort: "993", imapUser: "", password: "" };

type AccountsResult = { ok: true; items: AccountView[] } | { ok: false };

async function requestAccounts(): Promise<AccountsResult> {
  try {
    return { ok: true, items: await fetchJson<AccountView[]>("/api/accounts") };
  } catch {
    return { ok: false };
  }
}

function toState(result: AccountsResult): ListState {
  return result.ok ? { phase: "ready", items: result.items } : { phase: "error" };
}

/** Status-specific copy for a failed account create (502 = IMAP unreachable). */
function createFailureMessage(err: unknown): string {
  if (err instanceof FetchHttpError) {
    if (err.status === 502) return "Couldn't reach that IMAP server — check the host, port and app password.";
    if (err.status === 409) return "That account is already connected.";
    if (err.status === 422) return "Invalid account details — check the fields and try again.";
  }
  return "Couldn't add the account — the server request failed.";
}

function validate(form: FormState): string | null {
  if (!form.imapHost || !form.imapUser || !form.password) return "All fields are required.";
  const port = Number(form.imapPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "Port must be 1-65535.";
  return null;
}

// Accounts tab (QA MED-3): connect an IMAP account via check-first POST
// /api/accounts; connectivity failures surface as a friendly inline error.
// Only the masked view fields ever come back — never the stored password.
export default function AccountManager() {
  const [state, setState] = useState<ListState>(LOADING);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void requestAccounts().then((result) => setState(toState(result)));
  }, []);

  useEffect(() => {
    void requestAccounts().then((result) => setState(toState(result)));
  }, [load]);

  async function postAccount(body: {
    imapHost: string;
    imapPort: number;
    imapUser: string;
    password: string;
  }): Promise<void> {
    try {
      await fetchJson("/api/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setForm(EMPTY_FORM);
      setFormError(null);
      load();
    } catch (err) {
      setFormError(createFailureMessage(err));
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = validate(form);
    setFormError(problem);
    if (problem) return;
    setBusy(true);
    await postAccount({
      imapHost: form.imapHost,
      imapPort: Number(form.imapPort),
      imapUser: form.imapUser,
      password: form.password,
    });
    setBusy(false);
  }

  const field = "w-full rounded-md bg-slate-800 px-2 py-1 text-sm outline-none";
  return (
    <section className="space-y-4">
      {state.phase === "error" && (
        <ErrorBanner
          message="Couldn't load accounts — the server request failed."
          onRetry={() => {
            setState(LOADING);
            load();
          }}
        />
      )}
      {state.phase === "ready" && state.items.length === 0 && (
        <p className="text-sm text-slate-400">No accounts connected yet.</p>
      )}
      <ul className="space-y-2">
        {state.phase === "ready" &&
          state.items.map((a) => (
            <li key={a.id} className="rounded-lg bg-slate-900 p-3 text-sm">
              <span className="font-medium">{a.imapUser}</span>
              <span className="ml-2 text-slate-400">
                {a.imapHost}:{a.imapPort}
              </span>
            </li>
          ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="space-y-2 rounded-lg bg-slate-900 p-4 text-sm">
        <h2 className="font-medium">Add an IMAP account</h2>
        {formError && <p role="alert" className="text-red-300">{formError}</p>}
        <div className="flex gap-2">
          <input
            value={form.imapHost}
            onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
            placeholder="imap.example.com"
            aria-label="IMAP host"
            className={field}
          />
          <input
            value={form.imapPort}
            onChange={(e) => setForm({ ...form, imapPort: e.target.value })}
            aria-label="IMAP port"
            className="w-20 rounded-md bg-slate-800 px-2 py-1 text-sm outline-none"
          />
        </div>
        <input
          value={form.imapUser}
          onChange={(e) => setForm({ ...form, imapUser: e.target.value })}
          placeholder="you@example.com"
          aria-label="IMAP user"
          className={field}
        />
        <input
          type="password"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          placeholder="app password"
          aria-label="App password"
          className={field}
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-sky-600 px-3 py-1.5 hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "Checking…" : "Connect"}
        </button>
      </form>
    </section>
  );
}
