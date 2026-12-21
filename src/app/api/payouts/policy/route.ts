import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { setDualAbove } from "@/lib/payouts";

// Batches above this total need a second, different person to release them (0 turns it off)
export const PUT = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, z.object({ dualAbove: z.coerce.number().int().min(0).max(1e10) }));
  await db();
  await setDualAbove(u, d.dualAbove);
  return ok();
});
