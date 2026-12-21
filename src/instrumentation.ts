// Runs once when a Next.js server starts, before it accepts requests. The check lives in a Node-only file
// (this file is also compiled for the Edge runtime, which has no process.exit).
import type { Instrumentation } from "next";
import { reportError } from "./lib/monitor";

// Phase 9: errors Next.js catches outside our API wrapper (pages, server components, middleware) go to the same
// monitor. Only the path (without the query string, which may hold personal data) is recorded, never headers.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  await reportError(err, `${request.method} ${request.path.split("?")[0]}`, { kind: context.routeType, route: context.routePath });
};

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
