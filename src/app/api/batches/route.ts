import { z } from "zod";
import { db } from "@/lib/db";
import { Batch } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { oidZ } from "@/lib/validate";
import { MODES, payRights, prepareBatch } from "@/lib/payables";

// Maker step: approved payables -> a prepared batch (finance is emailed totals and a link, never bank details)
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, z.object({ ids: z.array(oidZ).min(1).max(300), mode: z.enum(MODES).default("NEFT"), note: z.string().trim().max(200).default("") }));
  await db();
  return ok(await prepareBatch(u, d.ids, d.mode, d.note));
});

export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  if (!(await payRights(u)).view) throw new HttpError(403, "Not allowed");
  return ok({ items: await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(50).lean() });
});
