import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { authoriseCron } from "@/lib/cronauth";
import { runReminders } from "@/lib/payouts";

// Payout reminders. Call hourly (or at least daily) with  Authorization: Bearer <CRON_SECRET>.
// Each schedule's reminder goes out once, from N days before the payout at the schedule's time.
async function run(req: Request) {
  authoriseCron(req);
  await db();
  return ok(await runReminders());
}
export const GET = handler(run);
export const POST = handler(run);
