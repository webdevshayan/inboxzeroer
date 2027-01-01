import { NextResponse, type NextRequest } from "next/server";
import { requiresSession, unauthorizedEnvelope } from "@/lib/auth/guard";
import { verifySession } from "@/lib/session";

// Guards every /api/* route except login and cron (bearer there) — contracts/api.md.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!requiresSession(pathname)) return NextResponse.next();

  const secret = process.env.SESSION_SECRET;
  if (!secret) return unauthorizedEnvelope();
  const token = request.cookies.get("iz_session")?.value;
  const claims = token ? await verifySession(token, secret) : null;
  if (!claims) return unauthorizedEnvelope();
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
