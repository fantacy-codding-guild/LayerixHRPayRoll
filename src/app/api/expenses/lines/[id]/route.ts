import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { removeLine, saveLine } from "@/lib/expenseservice";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser("emp");
  const { id } = await params;
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { throw new HttpError(400, "Invalid request"); }
  await db();
  const l = await saveLine(u, b, id);
  return ok({ id: String(l._id), amount: l.amount });
});

export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser("emp");
  const { id } = await params;
  await db();
  await removeLine(u, id);
  return ok();
});
