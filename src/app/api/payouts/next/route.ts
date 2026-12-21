import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { nextPayouts } from "@/lib/payouts";

// "Next payout 5 Jan: 14 payments, Rs 86,400" for the dashboard and Payments banner
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  return ok({ items: await nextPayouts(u) });
});
