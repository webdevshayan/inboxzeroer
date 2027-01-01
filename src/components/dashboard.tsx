"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import EmailList from "@/components/email-list";
import DraftReview from "@/components/draft-review";
import DigestView from "@/components/digest-view";
import AccountManager from "@/components/account-manager";
import RuleManager from "@/components/rule-manager";

type Tab = "emails" | "drafts" | "digest" | "accounts" | "rules";

const TABS: { id: Tab; label: string }[] = [
  { id: "emails", label: "Emails" },
  { id: "drafts", label: "Drafts" },
  { id: "digest", label: "Digest" },
  { id: "accounts", label: "Accounts" },
  { id: "rules", label: "Rules" },
];

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("emails");
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-8">
      <header className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">InboxZeroer</h1>
        <button onClick={() => void logout()} className="text-sm text-slate-400 hover:text-slate-200">
          Sign out
        </button>
      </header>
      <nav className="mb-6 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={
              t.id === tab
                ? "rounded-md bg-slate-700 px-3 py-1.5 text-sm"
                : "rounded-md px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200"
            }
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === "emails" && <EmailList />}
      {tab === "drafts" && <DraftReview />}
      {tab === "digest" && <DigestView />}
      {tab === "accounts" && <AccountManager />}
      {tab === "rules" && <RuleManager />}
    </main>
  );
}
