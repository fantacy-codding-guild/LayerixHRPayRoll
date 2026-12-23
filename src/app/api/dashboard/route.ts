import { db } from "@/lib/db";
import { Att, Branch, Company, Payslip, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { loadActor, reachFilter } from "@/lib/org";
import { reach } from "@/lib/permissions";
import { todayIST } from "@/lib/dates";
import { oidZ } from "@/lib/validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Numbers for the HR / owner / Finance dashboard. ?branch=<id> narrows it to one branch.
// People come from employee.view, pay from salary.view and payroll totals from report.statutory: a branch HR sees only
// their branches, and Finance sees payroll totals but nobody's individual salary.
export const GET = handler(async (req: Request) => {
  const u = await requireStaff();
  const actor = await loadActor(u);
  const want = new URL(req.url).searchParams.get("branch");
  const one = want ? { branchId: oidZ.parse(want) } : {};
  await db();
  const co = await Company.findById(u.cid);
  const low = co?.bandLow ?? 25000;
  const high = co?.bandHigh ?? 60000;
  const F = "name eid desig dept branch branchId basic hra ta sp exited active lwd";
  const within = (perm: Parameters<typeof reachFilter>[1]) => ({ cid: u.cid, role: "emp", deletedAt: { $exists: false }, $and: [one, reachFilter(actor, perm)] });

  const emps: A[] = await User.find(within("employee.view")).select(F).lean();
  const act = emps.filter((e) => !e.exited);
  const gross = (e: A) => (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0);
  const band = (g: number) => (g >= high ? "high" : g >= low ? "medium" : "low");

  // pay figures: only for people whose salary this person may see
  const seePay = reach(actor, "salary.view") !== "none";
  const paid: A[] = seePay ? (await User.find({ ...within("salary.view"), exited: { $ne: true } }).select(F).lean()).filter((e: A) => gross(e) > 0) : [];
  const bands = { high: { count: 0, amount: 0 }, medium: { count: 0, amount: 0 }, low: { count: 0, amount: 0 } };
  const depts = new Map<string, { count: number; amount: number }>();
  for (const e of paid) {
    const g = gross(e);
    const b = bands[band(g) as keyof typeof bands];
    b.count++; b.amount += g;
    const k = e.dept || "Unassigned";
    const d = depts.get(k) ?? { count: 0, amount: 0 };
    d.count++; d.amount += g;
    depts.set(k, d);
  }
  const top = [...paid].sort((a, b) => gross(b) - gross(a)).slice(0, 5).map((e) => ({
    id: String(e._id), name: e.name, eid: e.eid, desig: e.desig, dept: e.dept, gross: gross(e), band: band(gross(e)),
  }));

  // monthly payroll totals
  const totals = reach(actor, "report.statutory");
  const wide = totals === "all" && !want;
  const sum = (k: string) => ({ $sum: `$${k}` });
  const flag = (k: string) => ({ $sum: { $cond: [`$${k}`, 1, 0] } });
  const agg = totals === "none" ? [] : await Payslip.aggregate([
    { $match: { cid: u.cid, ...(wide ? {} : { uid: { $in: await User.distinct("_id", within("report.statutory")) } }) } },
    { $group: { _id: "$m", gross: sum("gross"), net: sum("net"), ctc: sum("ctc"), pfE: sum("pfE"), pfR: sum("pfR"), esiE: sum("esiE"), esiR: sum("esiR"),
        ptax: sum("ptax"), adv: sum("adv"), adm: sum("adm"), n: { $sum: 1 }, pub: flag("pub"), paid: flag("paid"), pfDone: flag("pfDone") } },
    { $sort: { _id: 1 } },
  ]);

  // branch by branch: people, who is in today and what is waiting
  const ids = act.map((e) => e._id);
  const [here, waiting, units]: A[] = await Promise.all([
    Att.find({ cid: u.cid, uid: { $in: ids }, d: todayIST(), s: { $ne: "A" } }).select("uid").lean(),
    Req.find({ cid: u.cid, uid: { $in: ids }, st: "pending" }).select("uid").lean(),
    Branch.find({ cid: u.cid, active: true }).select("name isMain").sort({ isMain: -1, name: 1 }).lean(),
  ]);
  const seen = new Set(emps.map((e) => String(e.branchId ?? "")));
  const all = reach(actor, "employee.view") === "all";
  const brOf = new Map(act.map((e) => [String(e._id), String(e.branchId ?? "")]));
  const tally = (rows: A[]) => { const m = new Map<string, number>(); for (const r of rows) { const k = brOf.get(String(r.uid)) ?? ""; m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const inToday = tally(here), pend = tally(waiting);
  const heads = new Map<string, number>(), pay = new Map<string, number>();
  for (const e of act) { const k = String(e.branchId ?? ""); heads.set(k, (heads.get(k) ?? 0) + 1); }
  for (const e of paid) { const k = String(e.branchId ?? ""); pay.set(k, (pay.get(k) ?? 0) + gross(e)); }
  const row = (id: string, name: string, isMain = false) => ({ id, name, isMain, people: heads.get(id) ?? 0, present: inToday.get(id) ?? 0, pending: pend.get(id) ?? 0, commitment: seePay ? pay.get(id) ?? 0 : null });
  const branches = units.filter((b: A) => (want ? String(b._id) === want : all || seen.has(String(b._id)))).map((b: A) => row(String(b._id), b.name, !!b.isMain));
  if (!want && heads.get("")) branches.push(row("", "No branch set"));

  return ok({
    company: { name: co?.name ?? "", bandLow: low, bandHigh: high },
    role: u.role, acc: u.acc, seePay, seeTotals: totals !== "none",
    headcount: { active: act.length, left: emps.length - act.length, invited: act.filter((e) => !e.active).length, withSalary: paid.length },
    today: { present: here.length, pending: waiting.length },
    branches,
    ...(u.acc.hrAll || u.acc.md ? { lastBackup: co?.lastBackup ?? null } : {}),
    commitment: paid.reduce((s, e) => s + gross(e), 0),
    bands,
    top,
    depts: [...depts.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount),
    months: agg.slice(-12),
  });
});
