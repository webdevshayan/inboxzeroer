import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Dashboard from "@/components/dashboard";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

// Server-side gate mirroring the API middleware for page rendering.
export default async function DashboardPage() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const secret = process.env.SESSION_SECRET ?? "";
  const claims = token ? await verifySession(token, secret) : null;
  if (!claims) redirect("/login");
  return <Dashboard />;
}
