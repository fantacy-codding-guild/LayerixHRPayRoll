import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { reachFilter, requirePerm, targetOf } from "@/lib/org";
import { can, manages } from "@/lib/permissions";
import { teamFilter } from "@/lib/scope";
import { monthZ } from "@/lib/validate";
import { loadCtx } from "@/lib/payservice";
import { monthSummary } from "@/lib/payroll";
import { holidayDates, leaveTypesOf, weeklyOffOf } from "@/lib/workflow";
import { todayIST } from "@/lib/dates";

// Month overview: the people whose attendance you may see (HR: everyone or their branches, manager: their team)
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("attendance.view");
  const m = monthZ.parse(new URL(req.url).searchParams.get("m") || todayIST().slice(0, 7));
  await db();
  const co = await Company.findById(u.cid);
  const f = u.acc.staff ? { cid: u.cid, role: "emp", exited: { $ne: true }, ...reachFilter(actor, "attendance.view") } : teamFilter(u.cid, actor, "attendance.view");
  const emps = await User.find(f).select("name eid dept branch branchId deptId teamId mgr doj basic hra ta sp").sort({ name: 1 }).limit(1000);
  const ctx = await loadCtx(u.cid, m, emps.map((e) => e._id));
  const types = leaveTypesOf(co);
  const rows = emps.map((e) => {
    const id = String(e._id);
    const att = ctx.att.get(id) ?? [];
    const cnt = (s: string) => att.filter((a: { s: string }) => a.s === s).length;
    const leaves = (ctx.leaves.get(id) ?? []).map((r: { d: { from: string; to: string; half?: string; c: string } }) => ({ from: r.d.from, to: r.d.to, half: r.d.half, p: types.find((t: { c: string }) => t.c === r.d.c)?.p ?? "none" }));
    const s = monthSummary(m, { weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, e.branch), att: att.map((a: { d: string; s: string }) => ({ d: a.d, s: a.s })), leaves, today: todayIST(), doj: e.doj });
    const t = targetOf(e), seeSal = can(actor, "salary.view", t) || (!!u.seeSal && manages(actor, "attendance.view", t)); // seeSal: HR let this manager see team pay
    return { gross: seeSal ? (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0) : null, id, name: e.name, eid: e.eid, dept: e.dept, present: cnt("P"), wfh: cnt("WFH"), site: cnt("CS"), half: cnt("HD"), leave: s.cl + s.ml, lop: s.lop, unmarked: s.unmarked.length };
  });
  return ok({ rows, m });
});
