// Runs once when a Next.js server starts, before it accepts requests. The check lives in a Node-only file
// (this file is also compiled for the Edge runtime, which has no process.exit).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
