import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { refreshDevice } from "@/lib/devices";
import { ipOf, limited } from "@/lib/ratelimit";

// A new access + refresh pair for the old refresh token (single use).
export const POST = handler(async (req: Request) => {
  const ip = ipOf(req);
  if (await limited(`refresh:${ip}`, 60, 60_000)) throw new HttpError(429, "Too many attempts. Wait a minute.");
  const { refresh } = await body(req, z.object({ refresh: z.string().min(30).max(200) }));
  await db();
  return ok(await refreshDevice(refresh, ip));
});
