import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { oidZ } from "@/lib/validate";
import { MODES, prepareBatch, visibleBatches } from "@/lib/payables";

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
  return ok({ items: (await visibleBatches(u, 50)).map((b: { items: unknown[] }) => ({ ...b, n: b.items.length, items: undefined })) }); // counts, not item ids
});
