/**
 * Statutory rates (Phase 5, F19 / F22 / F23) as data with an effective month: a change in law is a new row, not new code.
 * Pure module (no database), unit-tested with fixed expected amounts.
 *
 * // CA-CONFIRM: every value here is unconfirmed until the CA signs off. The LWF table in particular is NOT from a
 * client-supplied guide (the PT table is): each state is marked `verify`, and automatic LWF is off by default.
 */
import { stateOf } from "./ptrules.ts";

type Dated<T> = { from: string } & T;
const pick = <T>(rows: Dated<T>[], m: string): Dated<T> => [...rows].sort((a, b) => b.from.localeCompare(a.from)).find((r) => r.from <= m) ?? rows[0];

// ---------------- PF, EPS, EDLI, admin, ESIC ----------------
export type PfRates = {
  pf: number; eps: number; wageCeiling: number; admin: number; edli: number; edliCeiling: number;
  codeWages: boolean; // PF wages follow the Code on Social Security s.2(88): at least half of the pay (see codeWages())
  fromDay?: number;   // the row starts on this day of its first month: that month's ceilings are split by calendar days
};
const PF: Dated<PfRates>[] = [
  // EPF admin 0.50% of PF wages (since June 2018); EDLI 0.50% of PF wages up to Rs 15,000
  { from: "2018-06", pf: 12, eps: 8.33, wageCeiling: 15000, admin: 0.5, edli: 0.5, edliCeiling: 15000, codeWages: false },
  // CA-CONFIRM: the Code on Social Security came into force on 21 Nov 2025; its "wages" (s.2(88)) are used from the
  // first full month. The EPF Scheme, 2026 under the Code (G.S.R. 525(E)) applies from 1 July 2026, if the CA prefers that date.
  { from: "2025-12", pf: 12, eps: 8.33, wageCeiling: 15000, admin: 0.5, edli: 0.5, edliCeiling: 15000, codeWages: true },
  // CA-CONFIRM: S.O. 5109(E) raised the wage ceiling (EPF, EPS and EDLI) to Rs 25,000 from 17 September 2026.
  // September 2026 is split by days: 1-16 at Rs 15,000 and 17-30 at Rs 25,000 (a Rs 19,667 ceiling for the month).
  { from: "2026-09", fromDay: 17, pf: 12, eps: 8.33, wageCeiling: 25000, admin: 0.5, edli: 0.5, edliCeiling: 25000, codeWages: true },
];
export function pfRates(m: string): Dated<PfRates> {
  const r = pick(PF, m);
  if (!r.fromDay || r.fromDay <= 1 || r.from !== m) return r;
  const [y, mo] = m.split("-").map(Number);
  const prev = pick(PF, new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7));
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate(), before = r.fromDay - 1;
  const split = (a: number, b: number) => Math.round((a * before + b * (days - before)) / days);
  return { ...r, wageCeiling: split(prev.wageCeiling, r.wageCeiling), edliCeiling: split(prev.edliCeiling, r.edliCeiling) };
}

/**
 * "Wages" for PF and gratuity. Before the Code: basic (plus special allowance when the company counts it).
 * Under the Code on Social Security s.2(88): HRA and travel (and special allowance, unless the company counts it) are
 * left out, but what is left out above half of the total pay is added back, so wages are at least half of the pay.
 * CA-CONFIRM: whether special allowance counts as wages (company setting `pfSp`); half rounded to the nearest rupee.
 */
export function codeWages(s: { basic?: number; hra?: number; ta?: number; sp?: number }, m: string, spWage = false) {
  const own = (s.basic || 0) + (spWage ? s.sp || 0 : 0);
  if (!pfRates(m).codeWages) return own;
  const total = (s.basic || 0) + (s.hra || 0) + (s.ta || 0) + (s.sp || 0);
  return Math.max(own, Math.round(total / 2));
}

export type EsiRates = { emp: number; er: number; ceiling: number };
const ESI: Dated<EsiRates>[] = [{ from: "2019-07", emp: 0.75, er: 3.25, ceiling: 21000 }];
export const esiRates = (m: string) => pick(ESI, m);
/** ESIC contribution periods: April-September and October-March. Someone covered at the start stays covered to its end. */
export const esiPeriodStart = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo >= 4 && mo <= 9 ? `${y}-04` : mo >= 10 ? `${y}-10` : `${y - 1}-10`; };

// ---------------- Payment of Bonus Act ----------------
export type BonusRates = { minPct: number; maxPct: number; eligibleUpto: number; calcCeiling: number; minDays: number };
const BONUS: Dated<BonusRates>[] = [{ from: "2015-04", minPct: 8.33, maxPct: 20, eligibleUpto: 21000, calcCeiling: 7000, minDays: 30 }];
export const bonusRates = (m: string) => pick(BONUS, m);

// ---------------- Payment of Gratuity Act ----------------
export type GratuityRates = { days: number; divisor: number; minYears: number; cap: number; provisionPct: number };
const GRATUITY: Dated<GratuityRates>[] = [{ from: "2018-03", days: 15, divisor: 26, minYears: 5, cap: 2000000, provisionPct: 4.81 }];
export const gratuityRates = (m: string) => pick(GRATUITY, m);

/** Completed years of service: a part year above 6 months counts as a full year (Gratuity Act, s.2A / s.4). */
export function serviceYears(doj: string, lwd: string) {
  const a = new Date(`${doj}T00:00:00Z`), b = new Date(`${lwd}T00:00:00Z`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  // the anniversary day, capped at the month's length: someone who joined on 29 Feb completes a year on 28 Feb in other years
  const lastOfB = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 0)).getUTCDate();
  if (b.getUTCDate() < Math.min(a.getUTCDate(), lastOfB)) months -= 1;
  const years = Math.floor(months / 12), rest = months % 12;
  return { years, months: rest, counted: years + (rest > 6 ? 1 : 0) };
}
/** Gratuity on leaving: 15/26 x last monthly wages x counted years, if 5+ completed years; capped. */
/** `wage`: the last monthly wages (codeWages() of the salary structure; basic pay before the Code). */
export function gratuity(wage: number, doj: string, lwd: string, opts: { death?: boolean } = {}) {
  const r = gratuityRates(lwd.slice(0, 7));
  const s = serviceYears(doj, lwd);
  if (s.years < r.minYears && !opts.death) return { amt: 0, years: s.counted, why: `Less than ${r.minYears} years of service (${s.years} years ${s.months} months)` };
  const amt = Math.min(r.cap, Math.round((wage * r.days * s.counted) / r.divisor));
  return { amt, years: s.counted, why: `${r.days}/${r.divisor} x Rs ${wage} wages x ${s.counted} years${amt === r.cap ? ` (capped at Rs ${r.cap})` : ""}` };
}

// ---------------- Labour Welfare Fund ----------------
export type LwfSlab = { upto: number | null; emp: number; er: number };
export type LwfRule = { from: string; months: number[]; slabs: LwfSlab[]; pctEmp?: number; maxEmp?: number; erTimes?: number; verify: string };
const V = "Rate from general knowledge, not a client guide: confirm with your CA.";
const L = (months: number[], emp: number, er: number): LwfRule => ({ from: "2026-04", months, slabs: [{ upto: null, emp, er }], verify: V });
const HY = [6, 12], YR = [12], MO: number[] = [];
export const LWF: Record<string, LwfRule[] | "none"> = {
  KA: [L(YR, 50, 100)],
  MH: [{ from: "2026-04", months: HY, slabs: [{ upto: 3000, emp: 6, er: 18 }, { upto: null, emp: 12, er: 36 }], verify: `${V} Maharashtra may have revised these to Rs 25 / Rs 75.` }],
  TN: [L(YR, 20, 40)], TS: [L(YR, 2, 5)], AP: [L(YR, 30, 70)], GJ: [L(HY, 6, 12)], KL: [L(MO, 20, 20)], WB: [L(HY, 3, 15)],
  MP: [L(HY, 10, 30)], PB: [L(MO, 5, 20)], CH: [L(MO, 5, 20)], GA: [L(HY, 60, 180)], OD: [L(HY, 20, 40)], CG: [L(HY, 15, 45)],
  HR: [{ from: "2026-04", months: MO, slabs: [], pctEmp: 0.2, maxEmp: 31, erTimes: 2, verify: V }],
  // fractions of a rupee (Delhi Rs 0.75 / 2.25) can't sit on a whole-rupee payslip: enter by hand
  DL: [],
};

export type LwfOut = { emp: number; er: number; state?: string; why: string; warn?: string };
/** LWF on this month's payslip: only in the state's deduction months (June / December, December, or every month). */
export function lwfFor(i: { state?: string | null; m: string; gross: number }): LwfOut {
  const st = stateOf(i.state);
  if (!st) return { emp: 0, er: 0, why: "No branch state", warn: i.state ? `State "${i.state}" not recognised: LWF not worked out` : undefined };
  const rules = LWF[st.code];
  if (!rules) return { emp: 0, er: 0, state: st.code, why: `${st.name}: no LWF` };
  if (rules === "none" || !rules.length) return { emp: 0, er: 0, state: st.code, why: `${st.name}: LWF not loaded`, warn: `${st.name}: enter LWF by hand` };
  const r = pick(rules, i.m);
  const mo = Number(i.m.slice(5, 7));
  if (r.months.length && !r.months.includes(mo)) return { emp: 0, er: 0, state: st.code, why: `${st.name}: LWF is due in ${r.months.map((x) => MONTHS[x - 1]).join(" and ")}` };
  let emp: number, er: number;
  if (r.pctEmp) { emp = Math.min(r.maxEmp ?? Infinity, Math.round((i.gross * r.pctEmp) / 100)); er = emp * (r.erTimes ?? 1); }
  else { const s = r.slabs.find((x) => x.upto === null || i.gross <= x.upto)!; emp = s.emp; er = s.er; }
  return { emp, er, state: st.code, why: `${st.name}: LWF Rs ${emp} employee, Rs ${er} employer`, warn: `${st.name}: ${r.verify}` };
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const LWF_STATES = Object.keys(LWF);

// ---------------- statutory bonus ----------------
/**
 * Statutory bonus for a year: pct% of min(monthly wage, calc ceiling or minimum wage) for each month worked, for an
 * employee whose wage (basic + DA) is within the eligibility limit and who worked at least 30 days.  // CA-CONFIRM
 */
export function statutoryBonus(months: { m: string; wage: number; days: number }[], pct: number, minWage = 0) {
  if (!months.length) return { amt: 0, why: "No pay in the year" };
  const r = bonusRates(months[months.length - 1].m);
  const p = Math.min(r.maxPct, Math.max(r.minPct, pct));
  const days = months.reduce((a, x) => a + x.days, 0);
  if (days < r.minDays) return { amt: 0, why: `Worked fewer than ${r.minDays} days` };
  const elig = months.filter((x) => x.wage <= r.eligibleUpto);
  if (!elig.length) return { amt: 0, why: `Wage above Rs ${r.eligibleUpto} a month: not covered` };
  const base = elig.reduce((a, x) => a + Math.min(x.wage, Math.max(r.calcCeiling, minWage)), 0);
  return { amt: Math.round((base * p) / 100), why: `${p}% of Rs ${base} (${elig.length} month(s), wage counted up to Rs ${Math.max(r.calcCeiling, minWage)})` };
}

// ---------------- overtime ----------------
/** Factories Act s.59: twice the ordinary rate. Ordinary hourly rate = monthly gross / 26 days / 8 hours.  // CA-CONFIRM */
export const overtimePay = (gross: number, hours: number) => Math.round(((gross / 26 / 8) * 2) * hours);
