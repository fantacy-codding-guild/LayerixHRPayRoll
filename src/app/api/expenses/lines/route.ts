import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { saveLine } from "@/lib/expenseservice";

export const POST = handler(async (req: Request) => {
  const u = await requireUser("emp");
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { throw new HttpError(400, "Invalid request"); }
  await db();
  const l = await saveLine(u, b);
  return ok({ id: String(l._id), amount: l.amount });
});
