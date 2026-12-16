import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { requireUser } from "@/lib/auth";
import { daysInMonth, payrollFilter } from "@/lib/payroll";
import { loadCtx, newSlip } from "@/lib/payservice";
import { assertUnlocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";

export const GET = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const p = monthZ.safeParse(new URL(req.url).searchParams.get("m"));
  if (!p.success) throw new HttpError(400, "Invalid month");
  await db();
  const co = await Company.findById(u.cid).select("lockedMonths");
  const slips = await Payslip.find({ cid: u.cid, m: p.data }).populate("uid", "name eid").lean();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slips.sort((a: any, b: any) => String(a.uid?.eid).localeCompare(String(b.uid?.eid), undefined, { numeric: true }));
  const total = await User.countDocuments(payrollFilter(u.cid, p.data));
  return ok({ slips, total, locked: (co?.lockedMonths ?? []).includes(p.data) });
});

// Generate draft payslips for every eligible employee who doesn't have one yet.
// Attendance, leave, loan EMIs, custom components and (if enabled) TDS are filled in automatically.
export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const { m } = await body(req, z.object({ m: monthZ }));
  await db();
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, m);
  const monthEnd = `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
  const emps = await User.find(payrollFilter(u.cid, m));
  const have = new Set((await Payslip.find({ cid: u.cid, m }).select("uid")).map((s) => String(s.uid)));
  const todo = emps.filter((e) => !have.has(String(e._id)) && (!e.doj || e.doj <= monthEnd));
  const ctx = await loadCtx(u.cid, m, todo.map((e) => e._id));
  const docs = todo.map((e) => newSlip(e, co, m, ctx));
  if (docs.length) await Payslip.insertMany(docs);
  await audit(u, "generate", "payroll", m, `Generated ${docs.length} payslip(s) for ${m}`);
  return ok({ created: docs.length });
});
