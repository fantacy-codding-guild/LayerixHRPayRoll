import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { cancelBatch } from "@/lib/payables";

// Undo a prepared batch before release: its payments go back to the queue
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({ reason: z.string().trim().min(3, "Please give a reason").max(200) }));
  await db();
  await cancelBatch(u, id, d.reason);
  return ok();
});
