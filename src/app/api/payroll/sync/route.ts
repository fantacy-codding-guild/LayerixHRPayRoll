import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { requireUser } from "@/lib/auth";
import { loadCtx, recalcSlip } from "@/lib/payservice";
import { assertUnlocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";

// Re-read attendance, approved leave, loan EMIs and components into every DRAFT payslip of the month
export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const { m } = await body(req, z.object({ m: monthZ }));
  await db();
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, m);
  const slips = await Payslip.find({ cid: u.cid, m, pub: { $ne: true } });
  const emps = new Map((await User.find({ _id: { $in: slips.map((s) => s.uid) } })).map((e) => [String(e._id), e]));
  const ctx = await loadCtx(u.cid, m, slips.map((s) => s.uid));
  let n = 0;
  for (const s of slips) {
    const e = emps.get(String(s.uid));
    if (!e) continue;
    recalcSlip(s, e, co, ctx, true);
    await s.save();
    n++;
  }
  await audit(u, "sync", "payroll", m, `Synced ${n} draft payslip(s) from attendance and leave`);
  return ok({ synced: n });
});
