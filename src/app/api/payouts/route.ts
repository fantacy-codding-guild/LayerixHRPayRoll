import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { isDate, todayIST, addDays } from "@/lib/dates";
import { scheduleZ } from "@/lib/validate";
import { calendar, saveSchedule } from "@/lib/payouts";

// Payout calendar: schedules and the payout dates between from and to (default: today + 90 days)
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const q = new URL(req.url).searchParams;
  const from = isDate(q.get("from")) ? q.get("from")! : todayIST();
  const to = isDate(q.get("to")) && q.get("to")! >= from ? q.get("to")! : addDays(from, 90);
  await db();
  return ok(await calendar(u, from, to > addDays(from, 400) ? addDays(from, 400) : to));
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, scheduleZ);
  await db();
  return ok(await saveSchedule(u, d));
});
