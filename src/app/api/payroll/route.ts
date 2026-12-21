import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { payAccess } from "@/lib/payscope";
import { daysInMonth, payrollFilter } from "@/lib/payroll";
import { loadCtx, markArrears, newSlipsFor } from "@/lib/payservice";
import { assertUnlocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";

export const GET = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const p = monthZ.safeParse(new URL(req.url).searchParams.get("m"));
  if (!p.success) throw new HttpError(400, "Invalid month");
  const co = await Company.findById(u.cid).select("lockedMonths");
  const slips = await Payslip.find(a.slips({ m: p.data })).populate("uid", "name eid").lean();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slips.sort((a: any, b: any) => String(a.uid?.eid).localeCompare(String(b.uid?.eid), undefined, { numeric: true }));
  const total = await User.countDocuments(a.emps(payrollFilter(u.cid, p.data)));
  return ok({ slips, total, locked: (co?.lockedMonths ?? []).includes(p.data), all: a.all });
});

// Generate draft payslips for every eligible employee who doesn't have one yet.
// Attendance, leave, loan EMIs, custom components and (if enabled) TDS are filled in automatically.
export const POST = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const { m } = await body(req, z.object({ m: monthZ }));
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, m);
  const monthEnd = `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
  const emps = await User.find(a.emps(payrollFilter(u.cid, m))); // only the people this person runs payroll for
  const have = new Map<string, { ps?: string; pfW?: number; gross?: number }[]>();
  for (const s of await Payslip.find(a.slips({ m })).select("uid ps pfW gross").lean()) {
    const k = String(s.uid); have.set(k, [...(have.get(k) ?? []), s as { ps?: string; pfW?: number; gross?: number }]);
  }
  // monthly pay: one slip; weekly / twice a month: every period not yet generated
  const todo = emps.filter((e) => !e.doj || e.doj <= monthEnd);
  const ctx = await loadCtx(u.cid, m, todo.map((e) => e._id));
  const docs = todo.flatMap((e) => newSlipsFor(e, co, m, ctx, have.get(String(e._id)) ?? []));
  if (docs.length) {
    try { await Payslip.insertMany(docs); }
    catch (e) {
      if ((e as { code?: number }).code === 11000 && docs.some((d) => d.ps))
        throw new HttpError(409, "Weekly / twice-monthly payslips need a one-time database update: run npm run migrate:periods -- --apply");
      throw e;
    }
    await markArrears(u.cid, docs);
  }
  await audit(u, "generate", "payroll", m, `Generated ${docs.length} payslip(s) for ${m}`);
  return ok({ created: docs.length });
});
