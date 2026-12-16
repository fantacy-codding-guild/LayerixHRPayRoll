import { Att, Payslip, Req } from "./models";
import { compute, daysInMonth, emiForMonth, monthSummary, nextMonthDate, type Ex } from "./payroll";
import { suggestTds, monthsLeft } from "./tds";
import { fyOf, fyStartMonth, todayIST } from "./dates";
import { holidayDates, weeklyOffOf, leaveTypesOf } from "./workflow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Everything attendance / leave / loans / year-to-date needs for one month, fetched in a few queries (not per employee). */
export async function loadCtx(cid: unknown, m: string, uids?: unknown[]) {
  const uf = uids ? { uid: { $in: uids } } : {};
  const [att, leaves, loans, fy] = await Promise.all([
    Att.find({ cid, d: { $gte: `${m}-01`, $lte: `${m}-31` }, ...uf }).select("uid d s").lean(),
    Req.find({ cid, ty: "leave", st: "approved", "d.from": { $lte: `${m}-31` }, "d.to": { $gte: `${m}-01` }, ...uf }).select("uid d").lean(),
    Req.find({ cid, ty: "loan", st: "paid", ...uf }).select("uid d st").lean(),
    Payslip.find({ cid, m: { $gte: fyStartMonth(m), $lt: m }, ...uf }).select("uid gross pfE tds").lean(),
  ]);
  const group = (rows: A[]) => { const g = new Map<string, A[]>(); for (const r of rows) { const k = String(r.uid); (g.get(k) ?? g.set(k, []).get(k)!).push(r); } return g; };
  return { att: group(att), leaves: group(leaves), loans: group(loans), fy: group(fy) };
}
type Ctx = Awaited<ReturnType<typeof loadCtx>>;

/** Slip inputs derived from the rest of the system (attendance, leave, loans, components, TDS). */
export function deriveFields(emp: A, co: A, m: string, ctx: Ctx, sync: boolean) {
  const id = String(emp._id);
  const types = leaveTypesOf(co);
  let lop = 0, cl = 0, ml = 0;
  if (sync) {
    const leaves = (ctx.leaves.get(id) ?? []).map((r: A) => ({ from: r.d.from, to: r.d.to, half: r.d.half, p: types.find((t: A) => t.c === r.d.c)?.p ?? "none" }));
    const s = monthSummary(m, {
      weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, emp.branch), att: (ctx.att.get(id) ?? []).map((a: A) => ({ d: a.d, s: a.s })),
      leaves, today: todayIST(), doj: emp.doj, lwd: emp.exited ? emp.lwd : undefined,
    });
    lop = s.lop; cl = s.cl; ml = s.ml;
  }
  const comps = new Map<string, A>((co.components ?? []).map((c: A) => [c.k, c]));
  const ex: Ex[] = (emp.extras ?? []).filter((x: A) => comps.has(x.k) && x.a > 0).map((x: A) => ({ n: comps.get(x.k).n, t: comps.get(x.k).t === "d" ? "d" : "e", a: x.a }));
  const emi = (ctx.loans.get(id) ?? []).reduce((a: number, l: A) => a + emiForMonth(l, m), 0);
  return { lop, cl, ml, ex, emi };
}

export function tdsFor(emp: A, co: A, m: string, ctx: Ctx, base: { lop: number; wd: number; ex: Ex[]; emi: number }) {
  if (!co.tdsAuto) return 0;
  const first = compute(emp, { wd: base.wd, lop: base.lop, ex: base.ex, emi: base.emi, ceiling: co.pfCeiling, adminPct: co.adminPct ?? 1 });
  const rows = ctx.fy.get(String(emp._id)) ?? [];
  const sum = (k: string) => rows.reduce((a: number, r: A) => a + (r[k] || 0), 0);
  const decl = emp.tax?.fy === fyOf(m) ? emp.tax : undefined;
  return suggestTds({
    ytdGross: sum("gross"), ytdTds: sum("tds"), ytdPf: sum("pfE"), thisGross: first.gross, thisPf: first.pfE, left: monthsLeft(m),
    decl, annualHra: (emp.hra || 0) * 12, annualBasic: (emp.basic || 0) * 12, ptYear: 0,
  });
}

/** Full slip document for a new payslip. */
export function newSlip(emp: A, co: A, m: string, ctx: Ctx) {
  const wd = daysInMonth(m);
  const f = deriveFields(emp, co, m, ctx, co.autoSync !== false);
  const tds = tdsFor(emp, co, m, ctx, { lop: f.lop, wd, ex: f.ex, emi: f.emi });
  const c = compute(emp, { wd, lop: f.lop, adv: 0, ptax: 0, emi: f.emi, tds, ceiling: co.pfCeiling, adminPct: co.adminPct ?? 1, ex: f.ex });
  return {
    uid: emp._id, cid: emp.cid, m, wd, lop: f.lop, cl: f.cl, ml: f.ml, adv: 0, ptax: 0, emi: f.emi, tds, ex: f.ex, ...c,
    payDate: nextMonthDate(m, co.salaryDay), pfDate: nextMonthDate(m, co.pfDay),
  };
}

/** Recalculate an existing draft slip from its own values (optionally re-deriving attendance/leave/loan/TDS first). */
export function recalcSlip(s: A, emp: A, co: A, ctx: Ctx, resync: boolean) {
  if (resync) {
    const f = deriveFields(emp, co, s.m, ctx, true);
    s.lop = f.lop; s.cl = f.cl; s.ml = f.ml; s.emi = f.emi; s.ex = f.ex;
    s.tds = tdsFor(emp, co, s.m, ctx, { lop: f.lop, wd: s.wd, ex: f.ex, emi: f.emi }) || s.tds || 0;
  }
  Object.assign(s, compute(emp, { wd: s.wd, lop: s.lop || 0, adv: s.adv || 0, ptax: s.ptax || 0, emi: s.emi || 0, tds: s.tds || 0, ceiling: co.pfCeiling, adminPct: co.adminPct ?? 1, ex: s.ex ?? [] }));
}
