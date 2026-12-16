import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";

// Numbers for the HR / MD dashboard
export const GET = handler(async () => {
  const u = await requireStaff();
  await db();
  const co = await Company.findById(u.cid);
  const low = co?.bandLow ?? 25000;
  const high = co?.bandHigh ?? 60000;

  const emps = await User.find({ cid: u.cid, role: "emp" }).select("name eid desig dept basic hra ta sp exited active lwd");
  const act = emps.filter((e) => !e.exited);
  const gross = (e: (typeof emps)[number]) => (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0);
  const band = (g: number) => (g >= high ? "high" : g >= low ? "medium" : "low");
  const paid = act.filter((e) => gross(e) > 0);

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

  const sum = (k: string) => ({ $sum: `$${k}` });
  const flag = (k: string) => ({ $sum: { $cond: [`$${k}`, 1, 0] } });
  const agg = await Payslip.aggregate([
    { $match: { cid: u.cid } },
    { $group: { _id: "$m", gross: sum("gross"), net: sum("net"), ctc: sum("ctc"), pfE: sum("pfE"), pfR: sum("pfR"), esiE: sum("esiE"), esiR: sum("esiR"),
        ptax: sum("ptax"), adv: sum("adv"), adm: sum("adm"), n: { $sum: 1 }, pub: flag("pub"), paid: flag("paid"), pfDone: flag("pfDone") } },
    { $sort: { _id: 1 } },
  ]);

  return ok({
    company: { name: co?.name ?? "", bandLow: low, bandHigh: high },
    role: u.role,
    headcount: { active: act.length, left: emps.length - act.length, invited: act.filter((e) => !e.active).length, withSalary: paid.length },
    lastBackup: co?.lastBackup ?? null,
    commitment: paid.reduce((s, e) => s + gross(e), 0),
    bands,
    top,
    depts: [...depts.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount),
    months: agg.slice(-12),
  });
});
