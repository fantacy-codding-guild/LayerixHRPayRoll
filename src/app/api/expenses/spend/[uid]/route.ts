import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { spendLines } from "@/lib/expenseservice";
import { todayIST } from "@/lib/dates";

const M = /^\d{4}-(0[1-9]|1[0-2])$/;

export const GET = handler(async (req: Request, { params }: { params: Promise<{ uid: string }> }) => {
  const u = await requireUser();
  const { uid } = await params;
  const p = new URL(req.url).searchParams;
  const to = p.get("to") || todayIST().slice(0, 7), from = p.get("from") || to;
  if (!M.test(from) || !M.test(to) || !/^[0-9a-f]{24}$/.test(uid)) throw new HttpError(400, "Invalid request");
  await db();
  return ok({ lines: await spendLines(u, uid, from, to) });
});
