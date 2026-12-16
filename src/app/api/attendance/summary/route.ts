import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { teamFilter } from "@/lib/scope";
import { monthZ } from "@/lib/validate";
import { loadCtx } from "@/lib/payservice";
import { monthSummary } from "@/lib/payroll";
import { holidayDates, leaveTypesOf, weeklyOffOf } from "@/lib/workflow";
import { todayIST } from "@/lib/dates";

// Month overview for HR (everyone) or a manager (their team)
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const m = monthZ.parse(new URL(req.url).searchParams.get("m") || todayIST().slice(0, 7));
  await db();
  const co = await Company.findById(u.cid);
  const emps = await User.find(u.role === "hr" ? { cid: u.cid, role: "emp", exited: { $ne: true } } : u.role === "emp" ? teamFilter(u) : { _id: null }).select("name eid dept branch doj basic hra ta sp").sort({ name: 1 }).limit(1000);
  if (u.role === "md") throw new HttpError(403, "Not allowed");
  const ctx = await loadCtx(u.cid, m, emps.map((e) => e._id));
  const types = leaveTypesOf(co);
  const rows = emps.map((e) => {
    const id = String(e._id);
    const att = ctx.att.get(id) ?? [];
    const cnt = (s: string) => att.filter((a: { s: string }) => a.s === s).length;
    const leaves = (ctx.leaves.get(id) ?? []).map((r: { d: { from: string; to: string; half?: string; c: string } }) => ({ from: r.d.from, to: r.d.to, half: r.d.half, p: types.find((t: { c: string }) => t.c === r.d.c)?.p ?? "none" }));
    const s = monthSummary(m, { weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, e.branch), att: att.map((a: { d: string; s: string }) => ({ d: a.d, s: a.s })), leaves, today: todayIST(), doj: e.doj });
    const seeSal = u.role === "hr" || !!u.seeSal;
    return { gross: seeSal ? (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0) : null, id, name: e.name, eid: e.eid, dept: e.dept, present: cnt("P"), wfh: cnt("WFH"), site: cnt("CS"), half: cnt("HD"), leave: s.cl + s.ml, lop: s.lop, unmarked: s.unmarked.length };
  });
  return ok({ rows, m });
});
