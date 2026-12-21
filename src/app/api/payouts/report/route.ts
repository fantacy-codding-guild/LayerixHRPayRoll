import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addDays, isDate } from "@/lib/dates";
import { settledReport } from "@/lib/payouts";

// Settled-till view: paid / pending / upcoming / in approval for payments due from..to, plus failed lines and batches
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const q = new URL(req.url).searchParams;
  const from = q.get("from"), to = q.get("to");
  if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, "Pick a valid from and to date");
  if (to > addDays(from, 731)) throw new HttpError(400, "Pick a range of two years or less");
  await db();
  return ok(await settledReport(u, from, to, q.get("group") ?? undefined));
});
