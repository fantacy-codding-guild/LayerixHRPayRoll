import { addMonths, dayOfWeek, monthDays, monthsBetween } from "./dates.ts";
import { codeWages, esiRates, overtimePay, pfRates } from "./statrates.ts";

export type Struct = { basic?: number; hra?: number; ta?: number; sp?: number; pf?: boolean; esic?: boolean };
export type Ex = { n: string; t: "e" | "d"; a: number };
export type CalcIn = {
  wd: number; lop: number; adv?: number; ptax?: number; emi?: number; tds?: number; ceiling: boolean; adminPct?: number; ex?: Ex[];
  m?: string;          // month, for the rate tables (defaults to the current rules)
  epfo?: boolean;      // EPFO charges: admin 0.50% + EDLI 0.50% of PF wages (else the company's admin % of basic, as before)
  lwfE?: number; lwfR?: number; // Labour Welfare Fund, employee / employer
  esiCont?: boolean;   // covered by ESIC at the start of this contribution period: stays covered to its end
  otHrs?: number;      // overtime hours, paid at twice the ordinary rate
  spWage?: boolean;    // the company counts special allowance as PF wages (company.pfSp)
  pfUsed?: number;     // pay periods: PF wages already counted earlier this month (the wage ceiling is per month)
  esiMonthGross?: number; // pay periods: the month's gross, for the ESIC eligibility limit
  wageRule?: WageRule;
};
/**
 * What PF and ESIC are worked on (company.wageRule).
 * basic: Layerix's auditor-approved salary sheet: PF on Basic, ESIC on the gross.
 * code: the Code on Social Security, s.2(88) (in force since 21 Nov 2025): both on "wages", which are at least half of the pay.
 * CA-CONFIRM: the sheet's Basic is 40% of the gross, so the Code would give a higher PF. The auditor must say which applies.
 */
export type WageRule = "basic" | "code";

/** The payroll rules of a company, as compute() takes them. */
export const coOpts = (co: { pfCeiling?: boolean; pfSp?: boolean; adminPct?: number; epfo?: boolean; wageRule?: string }) => ({
  ceiling: co.pfCeiling !== false, spWage: !!co.pfSp, adminPct: co.adminPct ?? 1, epfo: !!co.epfo, wageRule: (co.wageRule === "code" ? "code" : "basic") as WageRule,
});

/**
 * Indian payroll maths (whole rupees).
 * - Payable days = working days - LOP (casual/medical leave are paid)
 * - PF: employee 12% of PF wages, capped at the wage ceiling if company.pfCeiling (Rs 15,000; Rs 25,000 from 17 Sep 2026);
 *   employer 12% (EPF 3.67% + EPS 8.33%). PF wages: basic; or, with the labour-code rule (WageRule), at least half of
 *   basic + HRA + travel + special from Dec 2025 (statrates.codeWages)
 * - Admin charges = adminPct % (default 1%) of earned basic; or, with EPFO charges on, admin 0.50% + EDLI 0.50% of PF wages
 * - ESIC (only if flagged and gross <= Rs 21,000, or covered at the start of the contribution period): employee 0.75%,
 *   employer 3.25%, rounded up. Rates come from lib/statrates.ts by month. With the labour-code rule the limit and the
 *   contributions are on wages (at least half of the gross) instead of the gross.
 * - LWF employee share is deducted, employer share is in CTC; overtime is 2x the ordinary rate (gross / 26 / 8)
 * - Custom components (bonus, arrears, other deductions) are added to gross / deducted as entered (not pro-rated)
 */
export function compute(s: Struct, o: CalcIn) {
  const pd = Math.max(0, Math.round((o.wd - o.lop) * 10) / 10);
  const f = o.wd > 0 ? pd / o.wd : 0;
  const r = (v?: number) => Math.round((v || 0) * f);
  const basic = r(s.basic), hra = r(s.hra), ta = r(s.ta), sp = r(s.sp);
  const ex = o.ex ?? [];
  const exE = ex.filter((x) => x.t === "e").reduce((a, x) => a + (x.a || 0), 0);
  const exD = ex.filter((x) => x.t === "d").reduce((a, x) => a + (x.a || 0), 0);
  const m = o.m ?? new Date().toISOString().slice(0, 7);
  const pr = pfRates(m), er = esiRates(m);
  // overtime: on the full monthly rate, not pro-rated
  const otAmt = o.otHrs ? overtimePay((s.basic || 0) + (s.hra || 0) + (s.ta || 0) + (s.sp || 0), o.otHrs) : 0;
  const gross = basic + hra + ta + sp + exE + otAmt;
  const code = o.wageRule === "code"; // both on the earned (pro-rated) amounts
  const wages = code ? codeWages({ basic, hra, ta, sp }, m, o.spWage) : basic + (o.spWage ? sp : 0);
  const pfWage = s.pf === false ? 0 : o.ceiling ? Math.max(0, Math.min(wages, pr.wageCeiling - (o.pfUsed || 0))) : wages;
  const pfE = Math.round((pfWage * pr.pf) / 100);
  const pfR = pfE;
  const adm = o.epfo ? Math.round((pfWage * pr.admin) / 100) : Math.round((basic * (o.adminPct ?? 1)) / 100);
  const edli = o.epfo ? Math.round((Math.min(pfWage, pr.edliCeiling) * pr.edli) / 100) : 0;
  const esiPay = code ? codeWages({ basic, hra, ta: ta + exE + otAmt, sp }, m, o.spWage) : gross;
  const esiMonth = o.esiMonthGross === undefined ? esiPay : code ? codeWages(s, m, o.spWage) : o.esiMonthGross;
  const esiOn = !!s.esic && gross > 0 && (esiMonth <= er.ceiling || !!o.esiCont);
  const esiW = esiOn ? esiPay : 0;
  const esiE = Math.ceil((esiW * er.emp) / 100);
  const esiR = Math.ceil((esiW * er.er) / 100);
  const adv = o.adv || 0, ptax = o.ptax || 0, emi = o.emi || 0, tds = o.tds || 0, lwfE = o.lwfE || 0, lwfR = o.lwfR || 0;
  const net = gross - pfE - esiE - ptax - lwfE - adv - emi - tds - exD;
  const ctc = gross + pfR + esiR + adm + edli + lwfR;
  return { pd, basic, hra, ta, sp, gross, pfW: pfWage, esiW, pfE, esiE, pfR, esiR, adm, edli, lwfE, lwfR, otHrs: o.otHrs || 0, otAmt, net, ctc, exE, exD };
}

export const daysInMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
};

// date (YYYY-MM-DD) on `day` of the month AFTER m
export const nextMonthDate = (m: string, day: number) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, mo, Math.min(day, last))).toISOString().slice(0, 10);
};

// Who is paid in month m: active employees with a salary, plus people who left during/after that month
export const payrollFilter = (cid: unknown, m: string, needBasic = true) => ({
  cid,
  role: "emp",
  ...(needBasic ? { basic: { $gt: 0 } } : {}),
  $or: [{ exited: { $ne: true } }, { lwd: { $gte: `${m}-01` } }],
});

// ---------- loans: EMI for a month ----------
type LoanLike = { d?: { amt?: number; months?: number; emi?: number; start?: string }; st?: string };
export function emiForMonth(l: LoanLike, m: string) {
  const d = l.d;
  if (!d || l.st !== "paid" || !d.start || !d.months || !d.amt || d.amt < 0) return 0;
  const i = monthsBetween(d.start, m);
  if (i < 0 || i >= d.months) return 0;
  const emi = d.emi && d.emi > 0 ? d.emi : Math.ceil(d.amt / d.months);
  const left = Math.max(0, d.amt - emi * i); // never more than is still owed, and never an EMI that adds to the salary
  return i === d.months - 1 ? left : Math.min(emi, left);
}
export const loanOutstanding = (l: LoanLike, upToMonth: string) => {
  const d = l.d;
  if (!d || l.st !== "paid" || !d.start || !d.months || !d.amt) return 0;
  let rec = 0;
  for (let i = 0; i < d.months; i++) { const m = addMonths(d.start, i); if (m <= upToMonth) rec += emiForMonth(l, m); }
  return Math.max(0, d.amt - rec);
};

// ---------- attendance + leave -> LOP / CL / ML ----------
export type Leave = { from: string; to: string; half?: string; p: string }; // p = cl | ml | lop | none
export type AttRec = { d: string; s: string };

/**
 * Working days = every day except weekly offs and holidays. For each working day up to `today`:
 *  - covered by approved leave -> counted as that leave type (half-day leave = 0.5)
 *  - attendance P / WFH / CS -> present, HD -> half day LOP, A -> LOP
 *  - nothing marked -> LOP (unmarked)
 * Days before joining and after the last working day are LOP too.
 */
export function monthSummary(m: string, o: { weeklyOff: number[]; holidays: string[]; att: AttRec[]; leaves: Leave[]; today: string; doj?: string; lwd?: string; from?: string; to?: string }) {
  const attOf = new Map(o.att.map((a) => [a.d, a.s]));
  const hol = new Set(o.holidays);
  const out = { lop: 0, cl: 0, ml: 0, unmarked: [] as string[] };
  for (const d of monthDays(m)) {
    if ((o.from && d < o.from) || (o.to && d > o.to)) continue; // pay periods: only this period's days
    if ((o.doj && d < o.doj) || (o.lwd && d > o.lwd)) { out.lop += 1; continue; }
    if (o.weeklyOff.includes(dayOfWeek(d)) || hol.has(d)) continue;
    if (d > o.today) continue;
    const lv = o.leaves.find((l) => d >= l.from && d <= l.to);
    const half = lv && lv.half && lv.from === lv.to;
    const s = attOf.get(d);
    if (lv && !half) { if (lv.p === "cl") out.cl += 1; else if (lv.p === "ml") out.ml += 1; else if (lv.p === "lop") out.lop += 1; continue; }
    if (lv && half) { if (lv.p === "cl") out.cl += 0.5; else if (lv.p === "ml") out.ml += 0.5; else if (lv.p === "lop") out.lop += 0.5; if (!s || s === "A") out.lop += 0.5; continue; }
    if (s === "P" || s === "WFH" || s === "CS") continue;
    if (s === "HD") { out.lop += 0.5; continue; }
    out.lop += 1;
    if (!s) out.unmarked.push(d);
  }
  return out;
}

// working days of a leave request (excludes weekly offs and holidays; half day = 0.5)
export function leaveDays(from: string, to: string, half: string | undefined, weeklyOff: number[], holidays: string[]) {
  const hol = new Set(holidays);
  let n = 0;
  for (let d = from; d <= to; d = new Date(new Date(d + "T00:00:00Z").getTime() + 86400e3).toISOString().slice(0, 10)) {
    if (!weeklyOff.includes(dayOfWeek(d)) && !hol.has(d)) n++;
    if (n > 366) break;
  }
  return half && from === to && n === 1 ? 0.5 : n;
}
