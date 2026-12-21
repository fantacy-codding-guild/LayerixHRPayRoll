import mongoose from "mongoose";
import { db } from "@/lib/db";

// Phase 8.6: health checks for the load balancer / Kubernetes. No sign-in, no details beyond up or down.
//   GET /api/health?live=1   liveness: the process answers (never touches the database)
//   GET /api/health          readiness: the database answers within 2 seconds
// (GET route handlers run per request by default since Next.js 15: no caching config needed)

export async function GET(req: Request) {
  const headers = { "cache-control": "no-store" };
  if (new URL(req.url).searchParams.get("live")) return Response.json({ ok: true }, { headers });
  const t = Date.now();
  try {
    await Promise.race([
      (async () => { await db(); await mongoose.connection.db!.admin().command({ ping: 1 }); })(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000)),
    ]);
    return Response.json({ ok: true, db: "up", ms: Date.now() - t, version: process.env.APP_VERSION || "dev" }, { headers });
  } catch {
    return Response.json({ ok: false, db: "down" }, { status: 503, headers });
  }
}
