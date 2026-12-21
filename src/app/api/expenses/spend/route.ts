import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { teamSpend } from "@/lib/expenseservice";
import { todayIST } from "@/lib/dates";

const M = /^\d{4}-(0[1-9]|1[0-2])$/;

// Team spend by person, category and month (?from=YYYY-MM&to=YYYY-MM). Limited to who expense.view_team covers.
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const p = new URL(req.url).searchParams;
  const to = p.get("to") || todayIST().slice(0, 7), from = p.get("from") || to;
  if (!M.test(from) || !M.test(to) || from > to) throw new HttpError(400, "Choose a valid month range");
  await db();
  return ok({ from, to, rows: await teamSpend(u, from, to) });
});
