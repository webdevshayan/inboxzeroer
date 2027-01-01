import type { MetadataRoute } from "next";

// Auth-gated self-hosted tool — nothing here is meant for public crawlers
// (QA LOW-3). SEO is a non-goal; disallow everything.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", disallow: "/" }],
  };
}
