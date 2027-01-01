"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, fetchJson } from "@/components/fetch-state";

type RuleType = "vip_sender" | "auto_archive" | "label";

interface RuleView {
  id: string;
  type: string;
  config: Record<string, string>;
  createdAt: number;
}

type ListState = { phase: "loading" } | { phase: "ready"; items: RuleView[] } | { phase: "error" };
const LOADING: ListState = { phase: "loading" };

type RulesResult = { ok: true; items: RuleView[] } | { ok: false };

// Rules per contracts/data.md — the config field each type carries.
const RULE_TYPES: { id: RuleType; label: string; field: string; placeholder: string }[] = [
  { id: "vip_sender", label: "VIP sender", field: "address", placeholder: "boss@example.com" },
  { id: "auto_archive", label: "Auto-archive", field: "pattern", placeholder: "newsletter" },
  { id: "label", label: "Label", field: "name", placeholder: "finance" },
];

function typeMeta(type: string) {
  return RULE_TYPES.find((t) => t.id === type);
}

async function requestRules(): Promise<RulesResult> {
  try {
    return { ok: true, items: await fetchJson<{ items: RuleView[] }>("/api/rules").then((b) => b.items) };
  } catch {
    return { ok: false };
  }
}

function toState(result: RulesResult): ListState {
  return result.ok ? { phase: "ready", items: result.items } : { phase: "error" };
}

/** One-line human rendering of a rule, config field first. */
function describe(rule: RuleView): string {
  const meta = typeMeta(rule.type);
  const value = meta ? rule.config[meta.field] ?? "" : JSON.stringify(rule.config);
  return meta ? `${meta.label}: ${value}` : `${rule.type}: ${value}`;
}

// Rules tab (QA MED-3): list, add and delete triage rules through the
// existing /api/rules routes. Bodies are plain-text interpolated only.
export default function RuleManager() {
  const [state, setState] = useState<ListState>(LOADING);
  const [type, setType] = useState<RuleType>("vip_sender");
  const [value, setValue] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void requestRules().then((result) => setState(toState(result)));
  }, []);

  useEffect(() => {
    void requestRules().then((result) => setState(toState(result)));
  }, [load]);

  async function postRule(body: { type: string; config: Record<string, string> }): Promise<boolean> {
    try {
      await fetchJson("/api/rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setFormError(null);
      setValue("");
      load();
      return true;
    } catch {
      setFormError("Couldn't save that rule — check the value and try again.");
      return false;
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const meta = typeMeta(type)!;
    if (!value.trim()) {
      setFormError(`${meta.field} is required.`);
      return;
    }
    setBusy(true);
    await postRule({ type, config: { [meta.field]: value.trim() } });
    setBusy(false);
  }

  async function remove(id: string) {
    try {
      await fetchJson(`/api/rules/${id}`, { method: "DELETE" });
      setFormError(null);
      load();
    } catch {
      setFormError("Couldn't delete that rule — the server request failed.");
    }
  }

  const meta = typeMeta(type)!;
  return (
    <section className="space-y-4">
      {state.phase === "error" && (
        <ErrorBanner
          message="Couldn't load rules — the server request failed."
          onRetry={() => {
            setState(LOADING);
            load();
          }}
        />
      )}
      {state.phase === "ready" && state.items.length === 0 && (
        <p className="text-sm text-slate-400">No rules yet.</p>
      )}
      <ul className="space-y-2">
        {state.phase === "ready" &&
          state.items.map((rule) => (
            <li key={rule.id} className="flex items-center justify-between rounded-lg bg-slate-900 p-3 text-sm">
              <span>{describe(rule)}</span>
              <button
                onClick={() => void remove(rule.id)}
                aria-label={`Delete rule ${describe(rule)}`}
                className="text-red-300 hover:text-red-200"
              >
                Delete
              </button>
            </li>
          ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="space-y-2 rounded-lg bg-slate-900 p-4 text-sm">
        <h2 className="font-medium">Add a rule</h2>
        {formError && <p role="alert" className="text-red-300">{formError}</p>}
        <div className="flex gap-2">
          <select
            value={type}
            onChange={(e) => setType(e.target.value as RuleType)}
            aria-label="Rule type"
            className="rounded-md bg-slate-800 px-2 py-1 outline-none"
          >
            {RULE_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={meta.placeholder}
            aria-label={meta.field}
            className="flex-1 rounded-md bg-slate-800 px-2 py-1 outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-sky-600 px-3 py-1.5 hover:bg-sky-500 disabled:opacity-50"
        >
          Add rule
        </button>
      </form>
    </section>
  );
}
