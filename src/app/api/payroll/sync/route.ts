import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { payAccess } from "@/lib/payscope";
import { loadCtx, markArrears, recalcSlip } from "@/lib/payservice";
import { assertUnlocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";

// Re-read attendance, approved leave, loan EMIs and components into every DRAFT payslip of the month
export const POST = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const { m } = await body(req, z.object({ m: monthZ }));
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, m);
  const slips = await Payslip.find(a.slips({ m, pub: { $ne: true }, finSt: { $nin: ["submitted", "confirmed"] } })); // not those waiting on Finance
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
  await markArrears(u.cid, slips);
  await audit(u, "sync", "payroll", m, `Synced ${n} draft payslip(s) from attendance and leave`);
  return ok({ synced: n });
});
