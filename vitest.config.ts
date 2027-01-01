import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Next's tsconfig sets "jsx": "preserve" (SWC owns it in `next build`); the
  // oxc transform vitest uses honors that and would refuse to compile JSX, so
  // force the automatic runtime here for tests/ui component tests.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    testTimeout: 20000,
    hookTimeout: 20000,
    // Sequential files: libsql's native module + per-file env memoization make
    // concurrent workers fragile in this sandbox (worker SIGABRT with parallel forks).
    fileParallelism: false,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
});
