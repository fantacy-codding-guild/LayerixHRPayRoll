import { Att, Branch, FnF, Payslip, Req, SalaryRev } from "./models";
import { compute, daysInMonth, emiForMonth, monthSummary, nextMonthDate, type Ex } from "./payroll";
import { suggestTds, monthsLeft } from "./tds";
import { fyOf, fyStartMonth, todayIST } from "./dates";
import { holidayDates, weeklyOffOf, leaveTypesOf } from "./workflow";
import { ptFor } from "./ptrules";
import { esiPeriodStart, lwfFor } from "./statrates";
import { periodsOf, type Freq, type Period } from "./periods";
import { addDays } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Everything attendance / leave / loans / year-to-date needs for one month, fetched in a few queries (not per employee). */
export async function loadCtx(cid: unknown, m: string, uids?: unknown[]) {
  const uf = uids ? { uid: { $in: uids } } : {};
  const [att, leaves, loans, fy, branches, revs, fnfs, month] = await Promise.all([
    Att.find({ cid, d: { $gte: `${m}-01`, $lte: `${m}-31` }, ...uf }).select("uid d s").lean(),
    Req.find({ cid, ty: "leave", st: "approved", "d.from": { $lte: `${m}-31` }, "d.to": { $gte: `${m}-01` }, ...uf }).select("uid d").lean(),
    Req.find({ cid, ty: "loan", st: "paid", ...uf }).select("uid d st").lean(),
    Payslip.find({ cid, m: { $gte: fyStartMonth(m), $lt: m }, ...uf }).select("uid m gross pfE tds ptax ptState esiE").lean(),
    Branch.find({ cid }).select("name state").lean(),
    SalaryRev.find({ cid, arrTotal: { $gt: 0 }, $or: [{ paidIn: null }, { paidIn: m }], eff: { $lte: m }, ...uf }).select("uid eff arr arrTotal").lean(),
    FnF.find({ cid, st: { $in: ["approved", "paid"] }, m, ...uf }).select("uid lines").lean(),
    Payslip.find({ cid, m, ps: { $type: "string" }, ...uf }).select("uid ps pfW gross").lean(), // this month's earlier pay periods
  ]);
  // professional tax follows the BRANCH's state: by branchId, else by the branch name copied on older records
  const stateBy = new Map<string, string>();
  for (const b of branches as A[]) { if (b.state) { stateBy.set(String(b._id), b.state); stateBy.set(`n:${String(b.name).trim().toLowerCase()}`, b.state); } }
  const group = (rows: A[]) => { const g = new Map<string, A[]>(); for (const r of rows) { const k = String(r.uid); (g.get(k) ?? g.set(k, []).get(k)!).push(r); } return g; };
  return { att: group(att), leaves: group(leaves), loans: group(loans), fy: group(fy), stateBy, revs: group(revs), fnf: new Map((fnfs as A[]).map((f) => [String(f.uid), f])), month: group(month) };
}
type Ctx = Awaited<ReturnType<typeof loadCtx>>;

/** Slip inputs derived from the rest of the system (attendance, leave, loans, components, TDS). */
export function deriveFields(emp: A, co: A, m: string, ctx: Ctx, sync: boolean, range?: { from: string; to: string }) {
  const id = String(emp._id);
  const types = leaveTypesOf(co);
  let lop = 0, cl = 0, ml = 0;
  if (sync) {
    const leaves = (ctx.leaves.get(id) ?? []).map((r: A) => ({ from: r.d.from, to: r.d.to, half: r.d.half, p: types.find((t: A) => t.c === r.d.c)?.p ?? "none" }));
    const s = monthSummary(m, {
      weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, emp.branch), att: (ctx.att.get(id) ?? []).map((a: A) => ({ d: a.d, s: a.s })),
      leaves, today: todayIST(), doj: emp.doj, lwd: emp.exited ? emp.lwd : undefined, ...(range ?? {}),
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
  const first = compute(emp, { ...calcOpts(emp, co, m, ctx), wd: base.wd, lop: base.lop, ex: base.ex, emi: base.emi });
  const rows = ctx.fy.get(String(emp._id)) ?? [];
  const sum = (k: string) => rows.reduce((a: number, r: A) => a + (r[k] || 0), 0);
  const decl = emp.tax?.fy === fyOf(m) ? emp.tax : undefined;
  return suggestTds({
    ytdGross: sum("gross"), ytdTds: sum("tds"), ytdPf: sum("pfE"), thisGross: first.gross, thisPf: first.pfE, left: monthsLeft(m),
    decl, annualHra: (emp.hra || 0) * 12, annualBasic: (emp.basic || 0) * 12, ptYear: sum("ptax"),
  });
}

export const branchState = (emp: A, ctx: Ctx) =>
  (emp.branchId && ctx.stateBy.get(String(emp.branchId))) || (emp.branch && ctx.stateBy.get(`n:${String(emp.branch).trim().toLowerCase()}`)) || "";

/** Automatic professional tax for this month's gross, or null when the company enters PT by hand. */
export function ptaxFor(emp: A, co: A, m: string, ctx: Ctx, gross: number, tds: number) {
  if (!co.ptAuto) return null;
  const rows: A[] = ctx.fy.get(String(emp._id)) ?? [];
  return ptFor({
    state: branchState(emp, ctx), m, gross, gender: emp.gender,
    itPayer: tds > 0 || rows.some((r) => (r.tds || 0) > 0), // CA-CONFIRM: "pays income tax" read as TDS deducted this year
    prior: rows.map((r) => ({ m: r.m, gross: r.gross || 0, ptax: r.ptax || 0, state: r.ptState })),
    last: !!(emp.exited && emp.lwd && String(emp.lwd).startsWith(m)),
  });
}

/** Arrears of salary revisions and the approved full and final settlement, as payslip lines. */
export function adjustments(emp: A, m: string, ctx: Ctx) {
  const id = String(emp._id);
  const adj: (Ex & { src: string })[] = [];
  for (const r of ctx.revs.get(id) ?? []) adj.push({ n: `Arrears: salary revision from ${r.eff}`, t: "e", a: r.arrTotal, src: `rev:${r._id}` });
  const f: A = ctx.fnf.get(id);
  for (const l of f?.lines ?? []) if (l.a) adj.push({ n: `F&F: ${l.n}`, t: l.t === "d" ? "d" : "e", a: l.a, src: `fnf:${f._id}` });
  return adj;
}

/** ESIC: covered at the start of the current contribution period (any ESIC deducted in it so far) = stays covered. */
const esiCont = (emp: A, m: string, ctx: Ctx) => {
  const from = esiPeriodStart(m);
  return (ctx.fy.get(String(emp._id)) ?? []).some((r: A) => r.m >= from && r.m < m && (r.esiE || 0) > 0);
};

/** Compute options that come from the company and the month (EPFO charges, ESIC continuation, LWF). */
export function calcOpts(emp: A, co: A, m: string, ctx: Ctx) {
  return { m, ceiling: co.pfCeiling, spWage: !!co.pfSp, adminPct: co.adminPct ?? 1, epfo: !!co.epfo, esiCont: esiCont(emp, m, ctx) };
}

/** Automatic LWF for this month's gross, or null when LWF is entered by hand. */
export function lwfOf(emp: A, co: A, m: string, ctx: Ctx, gross: number) {
  if (!co.lwfAuto) return null;
  return lwfFor({ state: branchState(emp, ctx), m, gross });
}

/** Full slip document for a new payslip. */
export function newSlip(emp: A, co: A, m: string, ctx: Ctx) {
  const wd = daysInMonth(m);
  const f = deriveFields(emp, co, m, ctx, co.autoSync !== false);
  const adj = adjustments(emp, m, ctx);
  const tds = tdsFor(emp, co, m, ctx, { lop: f.lop, wd, ex: [...f.ex, ...adj], emi: f.emi });
  const base = calcOpts(emp, co, m, ctx);
  const calc = (ptax: number, lwfE = 0, lwfR = 0) => compute(emp, { ...base, wd, lop: f.lop, adv: 0, ptax, emi: f.emi, tds, ex: [...f.ex, ...adj], lwfE, lwfR });
  const g0 = calc(0).gross;
  const pt = ptaxFor(emp, co, m, ctx, g0, tds);
  const lw = lwfOf(emp, co, m, ctx, g0);
  const ptax = pt?.amt ?? 0;
  const c = calc(ptax, lw?.emp ?? 0, lw?.er ?? 0);
  const fnf: A = ctx.fnf.get(String(emp._id));
  return {
    uid: emp._id, cid: emp.cid, m, wd, lop: f.lop, cl: f.cl, ml: f.ml, adv: 0, ptax, emi: f.emi, tds, ex: f.ex, adj, ...c,
    ...(pt ? { ptState: pt.state, ptNote: pt.why, ptWarn: pt.warn ?? "" } : {}),
    ...(lw ? { lwfState: lw.state } : {}), ...(fnf ? { fnf: fnf._id } : {}),
    payDate: nextMonthDate(m, co.salaryDay), pfDate: nextMonthDate(m, co.pfDay),
  };
}

/** The compute input for a saved slip's own values. */
const slipIn = (s: A, emp: A, co: A, ctx: Ctx) => ({
  ...calcOpts(emp, co, s.m, ctx), wd: s.wd, lop: s.lop || 0, adv: s.adv || 0, ptax: s.ptax || 0, emi: s.emi || 0, tds: s.tds || 0,
  ex: [...(s.ex ?? []), ...(s.adj ?? [])], lwfE: s.lwfE || 0, lwfR: s.lwfR || 0, otHrs: s.otHrs || 0,
});

/** Recalculate an existing draft slip from its own values (optionally re-deriving attendance/leave/loan/TDS first). */
export function recalcSlip(s: A, emp: A, co: A, ctx: Ctx, resync: boolean) {
  if (s.ps) { // a pay period's slip
    if (resync) return recalcPeriodSlip(s, emp, co, ctx);
    const prior = (ctx.month.get(String(emp._id)) ?? []).filter((x: A) => x.ps < s.ps);
    return void Object.assign(s, compute(emp, { ...slipIn(s, emp, co, ctx), pfUsed: prior.reduce((a: number, x: A) => a + (x.pfW || 0), 0), esiMonthGross: monthly(emp) }));
  }
  if (resync) {
    const f = deriveFields(emp, co, s.m, ctx, true);
    s.lop = f.lop; s.cl = f.cl; s.ml = f.ml; s.emi = f.emi; s.ex = f.ex;
    s.adj = adjustments(emp, s.m, ctx);
    const fnf: A = ctx.fnf.get(String(emp._id));
    s.fnf = fnf?._id;
    s.tds = tdsFor(emp, co, s.m, ctx, { lop: f.lop, wd: s.wd, ex: [...f.ex, ...s.adj], emi: f.emi }) || s.tds || 0;
    const gross = compute(emp, { ...slipIn(s, emp, co, ctx), ptax: 0, lwfE: 0, lwfR: 0 }).gross;
    if (!s.ptManual) {
      const pt = ptaxFor(emp, co, s.m, ctx, gross, s.tds || 0);
      if (pt) { s.ptax = pt.amt; s.ptState = pt.state; s.ptNote = pt.why; s.ptWarn = pt.warn ?? ""; }
    }
    if (!s.lwfManual) {
      const lw = lwfOf(emp, co, s.m, ctx, gross);
      if (lw) { s.lwfE = lw.emp; s.lwfR = lw.er; s.lwfState = lw.state; }
    }
  }
  Object.assign(s, compute(emp, slipIn(s, emp, co, ctx)));
}

/** After slips are saved: revisions whose arrears they carry are marked paid in that month (or freed again if dropped). */
export async function markArrears(cid: unknown, slips: A[]) {
  for (const s of slips) {
    const ids = (s.adj ?? []).filter((x: A) => String(x.src ?? "").startsWith("rev:")).map((x: A) => String(x.src).slice(4));
    await SalaryRev.updateMany({ cid, uid: s.uid, paidIn: s.m, _id: { $nin: ids } }, { $unset: { paidIn: 1 } });
    if (ids.length) await SalaryRev.updateMany({ cid, uid: s.uid, _id: { $in: ids } }, { $set: { paidIn: s.m } });
  }
}

// ---------------- pay periods (weekly / twice a month) ----------------
const monthly = (emp: A) => (emp.basic || 0) + (emp.hra || 0) + (emp.ta || 0) + (emp.sp || 0);

/**
 * One pay period's payslip. Every period pays its share of the month (with PF wages capped against what earlier periods
 * of the month used). The month's LAST period also carries everything assessed per calendar month on the month's
 * total: professional tax, LWF, TDS, loan EMIs, components, arrears and the full and final settlement.
 */
export function periodSlip(emp: A, co: A, m: string, ctx: Ctx, p: Period, prior: { pfW?: number; gross?: number }[]) {
  const wd = daysInMonth(m);
  const f = deriveFields(emp, co, m, ctx, co.autoSync !== false, { from: p.ps, to: p.pe });
  const lop = wd - p.days + f.lop; // days outside this period count as "not in this slip"
  const base = { ...calcOpts(emp, co, m, ctx), pfUsed: prior.reduce((a, x) => a + (x.pfW || 0), 0), esiMonthGross: monthly(emp) };
  const doc: A = { uid: emp._id, cid: emp.cid, m, ps: p.ps, pe: p.pe, pn: p.n, pof: p.of, wd, lop, cl: f.cl, ml: f.ml, adv: 0,
    payDate: addDays(p.pe, 2), pfDate: nextMonthDate(m, co.pfDay) };
  if (!p.last) return { ...doc, ptax: 0, emi: 0, tds: 0, ex: [], adj: [], ...compute(emp, { ...base, wd, lop }) };
  const full = deriveFields(emp, co, m, ctx, co.autoSync !== false); // the month, for components / EMIs / TDS
  const adj = adjustments(emp, m, ctx);
  const tds = tdsFor(emp, co, m, ctx, { lop: full.lop, wd, ex: [...full.ex, ...adj], emi: full.emi });
  const calc = (ptax: number, lwfE = 0, lwfR = 0) => compute(emp, { ...base, wd, lop, emi: full.emi, tds, ex: [...full.ex, ...adj], ptax, lwfE, lwfR });
  const monthGross = prior.reduce((a, x) => a + (x.gross || 0), 0) + calc(0).gross;
  const pt = ptaxFor(emp, co, m, ctx, monthGross, tds), lw = lwfOf(emp, co, m, ctx, monthGross);
  const c = calc(pt?.amt ?? 0, lw?.emp ?? 0, lw?.er ?? 0);
  const fnf: A = ctx.fnf.get(String(emp._id));
  return { ...doc, ptax: pt?.amt ?? 0, emi: full.emi, tds, ex: full.ex, adj, ...c,
    ...(pt ? { ptState: pt.state, ptNote: `${pt.why} (month total)`, ptWarn: pt.warn ?? "" } : {}), ...(lw ? { lwfState: lw.state } : {}), ...(fnf ? { fnf: fnf._id } : {}) };
}

/** The pay periods of month m this person should be paid for (inside their employment). */
export function periodsFor(emp: A, m: string): Period[] {
  return periodsOf(m, (emp.payFreq as Freq) || "monthly").filter((p) => (!emp.doj || p.pe >= emp.doj) && (!emp.exited || !emp.lwd || p.ps <= emp.lwd));
}

/** New slips for one person this month: the missing periods, in order. `have` = their slips already in the month. */
export function newSlipsFor(emp: A, co: A, m: string, ctx: Ctx, have: A[]) {
  if (!emp.payFreq || emp.payFreq === "monthly") return have.length ? [] : [newSlip(emp, co, m, ctx)];
  if (have.some((x) => !x.ps)) return []; // already paid monthly this month: never mix
  const prior: A[] = [...have];
  const out: A[] = [];
  for (const p of periodsFor(emp, m)) {
    if (have.some((x) => x.ps === p.ps)) continue;
    const d = periodSlip(emp, co, m, ctx, p, prior.filter((x) => x.ps < p.ps));
    out.push(d); prior.push(d);
  }
  return out;
}

/** Re-work a period slip from attendance / leave / loans (resync), keeping HR's own PT / LWF and the pay status. */
export function recalcPeriodSlip(s: A, emp: A, co: A, ctx: Ctx) {
  const p = periodsOf(s.m, (emp.payFreq as Freq) || "semi").find((x) => x.ps === s.ps) ?? { ps: s.ps, pe: s.pe, n: s.pn, of: s.pof, last: s.pn === s.pof, days: Number(s.pe.slice(8)) - Number(s.ps.slice(8)) + 1 };
  const prior = (ctx.month.get(String(emp._id)) ?? []).filter((x: A) => x.ps < s.ps);
  const d: A = periodSlip(emp, co, s.m, ctx, p, prior);
  for (const k of ["payDate", "pfDate", "uid", "cid", "m", "ps", "pe"]) delete d[k];
  if (s.ptManual) { delete d.ptax; delete d.ptState; delete d.ptNote; delete d.ptWarn; }
  if (s.lwfManual) { delete d.lwfE; delete d.lwfR; delete d.lwfState; }
  Object.assign(s, d);
  if (s.ptManual || s.lwfManual) Object.assign(s, compute(emp, { ...slipIn(s, emp, co, ctx), pfUsed: prior.reduce((a: number, x: A) => a + (x.pfW || 0), 0), esiMonthGross: monthly(emp) }));
}
