import type { NextConfig } from "next";

// Security headers on every route (QA MED-1). poweredByHeader stays off.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    // `/:path*` matches "/" as well (path-to-regexp zero-or-more segments).
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
