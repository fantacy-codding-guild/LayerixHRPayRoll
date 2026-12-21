import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { ingest, keyFor } from "@/lib/biometric";
import { limited } from "@/lib/ratelimit";

// Phase 8.4: punches from a biometric device or its gateway. See lib/biometric.ts for the rules.
export const POST = handler(async (req: Request) => {
  await db();
  const key = await keyFor(req.headers.get("x-api-key"));
  if (await limited(`bio:${key._id}`, 120, 60_000)) throw new HttpError(429, "Too many requests for this key. Slow down.");
  const d = await body(req, z.object({
    device: z.string().max(60).optional(),
    events: z.array(z.object({
      id: z.string().trim().min(1).max(100), code: z.string().trim().min(1).max(40),
      ts: z.union([z.string().max(40), z.number()]), dir: z.enum(["in", "out"]).optional(),
    })).min(1).max(500),
  }));
  return ok(await ingest(key, d.events));
});
