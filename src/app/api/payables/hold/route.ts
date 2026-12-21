import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { oidZ } from "@/lib/validate";
import { holdPayables } from "@/lib/payables";

// Keep approved payments out of batches for now (with a reason), or take them off hold
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, z.object({ ids: z.array(oidZ).min(1).max(300), hold: z.boolean(), reason: z.string().trim().max(200).default("") }));
  if (d.hold && d.reason.length < 3) throw new HttpError(400, "Please give a reason for holding");
  await db();
  return ok(await holdPayables(u, d.ids, d.hold, d.reason));
});
