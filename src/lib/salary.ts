/**
 * Salary structure and CTC: how a monthly gross ("salary scale") splits into Basic, HRA, travel and special allowance,
 * what is deducted, and what the person costs the company.
 *
 * The defaults are Layerix's auditor-approved salary sheet: Basic 40% of the gross, HRA 40% of Basic, travel 22% of the
 * gross and special allowance the rest (22%); PF 12% of Basic, ESIC on the gross up to its limit, PF admin 1% of Basic.
 * Every amount comes from compute(), the same function payslips use, so a breakup and a full month's payslip agree.
 * Pure (no database): the pages, the import, the PDF and the tests all use it.
 */
import { coOpts, compute, type Ex, type Struct, type WageRule } from "./payroll.ts";
import { fyMonths, ptFor } from "./ptrules.ts";
import { codeWages, esiRates, gratuityRates } from "./statrates.ts";

export type Split = { basic: number; hra: number; ta: number }; // basic and travel: % of the gross; hra: % of Basic; special: the rest
export type Parts = { basic: number; hra: number; ta: number; sp: number };
export const SHEET_SPLIT: Split = { basic: 40, hra: 40, ta: 22 };
/** What is left for special allowance, in % of the gross. */
export const restPct = (s: Split) => Math.round((100 - s.basic - (s.basic * s.hra) / 100 - s.ta) * 100) / 100;

export type PayRules = {
  split: Split; wageRule: WageRule; pfCeiling: boolean; pfSp: boolean; adminPct: number; epfo: boolean; ptAuto: boolean;
  ctcGrat: boolean; ctcBonus: boolean; bonusPct: number; ctcIns: number; // shown in the CTC only: never paid or deducted monthly
};
/** Company fields the rules need (for select()). */
export const RULE_FIELDS = "salSplit wageRule pfCeiling pfSp adminPct epfo ptAuto ctcGrat ctcBonus bonusPct ctcIns";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function payRules(co: any): PayRules {
  const c = co ?? {}, x = c.salSplit ?? {}, o = coOpts(c);
  return {
    split: { basic: x.basic ?? SHEET_SPLIT.basic, hra: x.hra ?? SHEET_SPLIT.hra, ta: x.ta ?? SHEET_SPLIT.ta },
    wageRule: o.wageRule, pfCeiling: o.ceiling, pfSp: o.spWage, adminPct: o.adminPct, epfo: o.epfo, ptAuto: !!c.ptAuto,
    ctcGrat: !!c.ctcGrat, ctcBonus: !!c.ctcBonus, bonusPct: c.bonusPct ?? 8.33, ctcIns: c.ctcIns ?? 0,
  };
}

const total = (s: Partial<Parts>) => (s.basic || 0) + (s.hra || 0) + (s.ta || 0) + (s.sp || 0);

/** Whole rupees that always add up to the gross: special allowance takes the rounding. */
export function splitGross(gross: number, x: Split): Parts {
  const g = Math.max(0, Math.round(gross));
  const basic = Math.min(g, Math.round((g * x.basic) / 100));
  const hra = Math.min(g - basic, Math.round((basic * x.hra) / 100));
  const ta = Math.min(g - basic - hra, Math.round((g * x.ta) / 100));
  return { basic, hra, ta, sp: g - basic - hra - ta };
}

/** Is this pay within the ESIC limit? (Whether the company or person is exempt is HR's call.) */
export const esiDue = (s: Partial<Parts>, r: PayRules, m: string) =>
  total(s) > 0 && (r.wageRule === "code" ? codeWages(s, m, r.pfSp) : total(s)) <= esiRates(m).ceiling;

/** Someone's fixed monthly components as payslip lines (components the company has removed are left out, as on payslips). */
export const exLines = (extras: { k?: string | null; a?: number | null }[] = [], comps: { k?: string | null; n?: string | null; t?: string | null }[] = []): Ex[] =>
  extras.flatMap((x) => { const c = comps.find((y) => y.k === x.k); return c && (x.a ?? 0) > 0 ? [{ n: c.n ?? "", t: c.t === "d" ? "d" as const : "e" as const, a: x.a! }] : []; });

type Opts = { m: string; state?: string | null; gender?: string; ex?: Ex[] };

/** A full month's pay and its cost, and the same for a year. Before income tax, which depends on the person's declaration. */
export function breakup(s: Struct, r: PayRules, o: Opts) {
  const c = compute(s, { ...coOpts(r), m: o.m, wd: 1, lop: 0, ex: o.ex });
  // professional tax over the financial year (some states take more in February, or settle half-yearly)
  const pt: { m: string; gross: number; ptax: number }[] = [];
  if (r.ptAuto && o.state && c.gross > 0) for (const m of fyMonths(o.m)) pt.push({ m, gross: c.gross, ptax: ptFor({ state: o.state, m, gross: c.gross, gender: o.gender, prior: pt }).amt });
  const ptax = pt.map((x) => x.ptax).sort((a, b) => a - b)[5] ?? 0; // the usual month
  const ptYear = pt.reduce((a, x) => a + x.ptax, 0);
  // set aside for later, so in the CTC only when the company shows them
  const grat = r.ctcGrat ? Math.round((codeWages(s, o.m, r.pfSp) * gratuityRates(o.m).provisionPct) / 100) : 0; // the wages gratuity is paid on
  const bonus = r.ctcBonus ? Math.round((c.basic * r.bonusPct) / 100) : 0;
  const ins = c.gross > 0 ? r.ctcIns : 0;
  const ded = c.pfE + c.esiE + ptax + c.exD, net = c.gross - ded, ctc = c.ctc + grat + bonus + ins;
  return {
    basic: c.basic, hra: c.hra, ta: c.ta, sp: c.sp, exE: c.exE, gross: c.gross, pfE: c.pfE, esiE: c.esiE, ptax, exD: c.exD, ded, net,
    pfR: c.pfR, esiR: c.esiR, adm: c.adm, edli: c.edli, grat, bonus, ins, ctc, ex: o.ex ?? [],
    year: { ptax: ptYear, ded: (ded - ptax) * 12 + ptYear, net: (c.gross - ded + ptax) * 12 - ptYear },
  };
}
export type Breakup = ReturnType<typeof breakup>;

export type Row = { n: string; m: number; y: number; kind?: "total" | "head" };
/** The breakup as table rows (monthly and annual), for the pages and the PDF. Lines that don't apply are left out. */
export function breakupRows(b: Breakup, r: PayRules): Row[] {
  const l = (n: string, m: number, y = m * 12): Row => ({ n, m, y }), some = (n: string, m: number, y?: number) => (m || y ? [l(n, m, y)] : []);
  const t = (n: string, m: number, y = m * 12): Row => ({ n, m, y, kind: "total" }), h = (n: string): Row => ({ n, m: 0, y: 0, kind: "head" });
  const ex = (k: "e" | "d") => b.ex.filter((x) => x.t === k && x.a).map((x) => l(x.n, x.a));
  return [
    h("Earnings"), l("Basic", b.basic), l("House rent allowance", b.hra), l("Travel allowance", b.ta), l("Special allowance", b.sp), ...ex("e"), t("Gross salary", b.gross),
    h("Deductions"), l("Provident fund (employee)", b.pfE), ...some("ESIC (employee)", b.esiE), ...some("Professional tax", b.ptax, b.year.ptax), ...ex("d"), t("Total deductions", b.ded, b.year.ded),
    t("Take-home", b.net, b.year.net),
    h("Paid by the company on top"), l("Provident fund (employer)", b.pfR), ...some("ESIC (employer)", b.esiR), ...some("PF admin charges", b.adm), ...some("EDLI", b.edli),
    ...some("Gratuity", b.grat), ...some(`Annual bonus (${r.bonusPct}% of Basic)`, b.bonus), ...some("Insurance", b.ins), t("Total cost to company (CTC)", b.ctc),
  ];
}

/** The monthly gross that gives this take-home (at least) or costs this CTC (at most), with the company's split. */
export function grossFor(kind: "net" | "ctc", target: number, r: PayRules, o: Opts & { pf?: boolean }): number {
  if (!(target > 0)) return 0;
  const at = (g: number) => { const s = splitGross(g, r.split); return breakup({ ...s, pf: o.pf, esic: esiDue(s, r, o.m) }, r, o)[kind]; };
  let g = Math.round(target);
  if (kind === "net") {
    // take-home never grows faster than the gross, so adding what is missing can't overshoot (except across the ESIC limit)
    for (let i = 0; i < 500 && at(g) < target; i++) g += Math.max(1, Math.floor(target - at(g)));
    while (g > 0 && at(g - 1) >= target) g--;
  } else {
    for (let i = 0; i < 500 && at(g) > target && g > 0; i++) g = Math.max(0, g - Math.max(1, Math.floor((at(g) - target) / 1.6)));
    while (at(g + 1) <= target) g++;
  }
  return g;
}

/**
 * Import: a row with only a Monthly Gross gets the four parts from it; a row with both must agree. Changes `d` and
 * returns the problem, if any. `now`: the person's present pay, so an unchanged gross keeps their own split.
 */
export function fillFromGross(d: Record<string, unknown>, r: PayRules, now?: Partial<Parts>): string | undefined {
  const g = d.gross as number | undefined;
  delete d.gross;
  if (g === undefined) return;
  const given = (["basic", "hra", "ta", "sp"] as const).filter((k) => d[k] !== undefined);
  if (!given.length) { if (g > 0 && !(now && total(now) === g)) Object.assign(d, splitGross(g, r.split)); return; }
  const sum = total(d as Partial<Parts>);
  if (Math.abs(sum - g) > 1) return `Monthly Gross is ${g} but Basic, HRA, Travel and Special add up to ${sum}: correct one of them, or leave those four empty to have them worked out`;
}
