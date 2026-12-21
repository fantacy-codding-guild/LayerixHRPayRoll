import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { scheduleZ } from "@/lib/validate";
import { saveSchedule } from "@/lib/payouts";

// Change a schedule (turn it off with active: false; schedules are kept for history, never deleted)
export const PUT = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, scheduleZ);
  await db();
  return ok(await saveSchedule(u, d, id));
});
