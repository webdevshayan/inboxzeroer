"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (res.ok) {
      router.push("/dashboard");
      router.refresh();
      return;
    }
    const data = (await res.json()) as { error?: string };
    setError(data.error ?? "login failed");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm items-center px-6">
      <form onSubmit={onSubmit} className="w-full space-y-4 rounded-xl bg-slate-900 p-6">
        <h1 className="text-xl font-semibold">InboxZeroer</h1>
        <label className="block text-sm">
          <span className="mb-1 block text-slate-400">Username</span>
          <input
            className="w-full rounded-md bg-slate-800 px-3 py-2 text-sm outline-none"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-slate-400">Password</span>
          <input
            type="password"
            className="w-full rounded-md bg-slate-800 px-3 py-2 text-sm outline-none"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          className="w-full rounded-md bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500"
        >
          Sign in
        </button>
      </form>
    </main>
  );
}
