import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { payAccess } from "@/lib/payscope";
import { monthZ } from "@/lib/validate";
import { precheck } from "@/lib/precheck";

// ?m=YYYY-MM: blockers and warnings for the month's payroll
export const GET = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const p = monthZ.safeParse(new URL(req.url).searchParams.get("m"));
  if (!p.success) throw new HttpError(400, "Invalid month");
  return ok(await precheck(a.u.cid, p.data, a.uids));
});
