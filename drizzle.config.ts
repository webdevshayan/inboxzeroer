import { defineConfig } from "drizzle-kit";

// Reads DATABASE_URL from env; `file:./local.db` locally, `libsql://…` for Turso.
// drizzle-kit only generates SQL here (no connection), so no auth token needed;
// applying migrations goes through `npm run migrate`, which honours
// DATABASE_AUTH_TOKEN for remote libsql:// URLs.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "file:./local.db",
  },
});
