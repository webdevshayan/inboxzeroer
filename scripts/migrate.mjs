// Minimal migrator over the checked-in drizzle/ SQL (up blocks only; the
// `-- down:` section of each file is executed by the migrations gate test).
// Usage: DATABASE_URL=file:./local.db npm run migrate
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { existsSync } from "node:fs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required (e.g. file:./local.db)");
  process.exit(1);
}
if (url.startsWith("libsql://") && !process.env.DATABASE_AUTH_TOKEN) {
  console.error("DATABASE_AUTH_TOKEN is required for libsql:// URLs");
  process.exit(1);
}

const client = createClient({
  url,
  authToken: process.env.DATABASE_AUTH_TOKEN,
});
const db = drizzle(client);
const folder = new URL("../drizzle/", import.meta.url).pathname;
if (!existsSync(folder)) {
  console.error(`migrations folder missing: ${folder}`);
  process.exit(1);
}
try {
  await migrate(db, { migrationsFolder: folder });
  console.log("migrations applied");
} catch (err) {
  console.error("migration failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
} finally {
  client.close();
}
