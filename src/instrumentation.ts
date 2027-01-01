// Boot hook: fail fast on invalid env, naming each offender, non-zero exit.
// NOTE: user seeding lives in lib/boot.ts (ensureOperatorSeeded, memoized) and
// is invoked from the auth paths — Next compiles instrumentation for the edge
// runtime too, where node:crypto/libsql cannot be bundled.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { BootEnvError, getEnv } = await import("@/lib/env");
  try {
    getEnv(); // first access validates — BootEnvError names each offender
  } catch (err) {
    if (err instanceof BootEnvError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}
