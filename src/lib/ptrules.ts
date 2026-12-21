/**
 * State professional tax (Phase 5). PT is a flat rupee amount from the state's slab table, not a percentage, and never
 * more than Rs 2,500 a person a financial year (Constitution, Art. 276(2)). The state is the employee's BRANCH state.
 *
 * Every number below is data with an effective month, so a state's revision is a new row, never a code change.
 * Source: the client's "State Professional Tax: slabs, effective % & how to calculate (FY 2026-27)" guide.
 * // CA-CONFIRM: all slabs, the Feb top-ups, the women's exemption and the half-yearly / annual collection method
 * are unconfirmed until the CA signs off. Rules marked `verify` are known to be uncertain in the source itself.
 *
 * Pure module (no database) so it is unit-tested with fixed expected amounts.
 */

/** upto = inclusive upper bound of the slab on the cycle's gross (monthly, half-yearly or annual); null = and above. */
export type Slab = { upto: number | null; amt: number };
export type PtRule = {
  from: string;                       // first month (YYYY-MM) the rule applies
  cycle: "month" | "half" | "year";   // gross the slabs are read against; half = Apr-Sep / Oct-Mar; year = Apr-Mar
  slabs: Slab[];
  women?: Slab[];                     // separate slabs for women (Maharashtra)
  feb?: Record<number, number>;       // in February an amount of key is replaced by value (Rs 200 -> Rs 300)
  itOnly?: boolean;                   // only people who pay income tax (Punjab)
  verify?: string;                    // the source itself says to check this
};
export type StateInfo = { code: string; name: string; rules: PtRule[]; none?: string; missing?: string };

const S = (upto: number | null, amt: number): Slab => ({ upto, amt });
export const PT_YEAR_CAP = 2500; // Art. 276(2)

// From FY 2026-27. Months before the first rule use the first rule.
export const PT_STATES: StateInfo[] = [
  { code: "AP", name: "Andhra Pradesh", rules: [{ from: "2026-04", cycle: "month", slabs: [S(15000, 0), S(20000, 150), S(null, 200)] }] },
  { code: "AS", name: "Assam", rules: [{ from: "2026-04", cycle: "month", slabs: [S(15000, 0), S(24999, 180), S(null, 208)], verify: "Lowest slab may still be Rs 10,000 (older notification)." }] },
  { code: "BR", name: "Bihar", rules: [{ from: "2026-04", cycle: "year", slabs: [S(300000, 0), S(500000, 1000), S(1000000, 2000), S(null, 2500)] }] },
  { code: "GJ", name: "Gujarat", rules: [{ from: "2026-04", cycle: "month", slabs: [S(12000, 0), S(null, 200)] }] },
  { code: "JH", name: "Jharkhand", rules: [{ from: "2026-04", cycle: "year", slabs: [S(300000, 0), S(500000, 1200), S(800000, 1800), S(1000000, 2100), S(null, 2500)] }] },
  { code: "KA", name: "Karnataka", rules: [{ from: "2026-04", cycle: "month", slabs: [S(24999, 0), S(null, 200)], feb: { 200: 300 } }] },
  { code: "KL", name: "Kerala", rules: [{ from: "2026-04", cycle: "half", slabs: [S(11999, 0), S(17999, 320), S(29999, 450), S(44999, 600), S(99999, 750), S(124999, 1000), S(null, 1250)] }] },
  { code: "MP", name: "Madhya Pradesh", rules: [{ from: "2026-04", cycle: "year", slabs: [S(225000, 0), S(300000, 1500), S(400000, 2000), S(null, 2500)] }] },
  { code: "MH", name: "Maharashtra", rules: [{ from: "2026-04", cycle: "month", slabs: [S(7500, 0), S(10000, 175), S(null, 200)], women: [S(25000, 0), S(null, 200)], feb: { 200: 300 } }] },
  { code: "NL", name: "Nagaland", rules: [{ from: "2026-04", cycle: "month", slabs: [S(3999, 0), S(4999, 35), S(6999, 75), S(8999, 110), S(11999, 180), S(null, 208)] }] },
  { code: "PB", name: "Punjab", rules: [{ from: "2026-04", cycle: "month", slabs: [S(null, 200)], itOnly: true, verify: "Only income-tax payers; a Rs 2,200 lump sum by 30 April is not handled." }] },
  { code: "TN", name: "Tamil Nadu", rules: [{ from: "2026-04", cycle: "half", slabs: [S(21000, 0), S(30000, 180), S(45000, 425), S(60000, 930), S(75000, 1025), S(null, 1250)], verify: "Greater Chennai slabs; other municipalities differ." }] },
  { code: "TS", name: "Telangana", rules: [{ from: "2026-04", cycle: "month", slabs: [S(15000, 0), S(20000, 150), S(null, 200)] }] },
  { code: "WB", name: "West Bengal", rules: [
    // CA-CONFIRM: the guide gives only the top old slab (Rs 200 above Rs 40,000); the lower old slabs are the long-standing ones
    { from: "2026-04", cycle: "month", slabs: [S(10000, 0), S(15000, 110), S(25000, 130), S(40000, 150), S(null, 200)], verify: "Old slabs below Rs 40,000 not in the guide." },
    { from: "2026-10", cycle: "month", slabs: [S(20000, 0), S(30000, 100), S(50000, 140), S(100000, 170), S(null, 208)] },
  ] },
  // levied, but the guide does not give complete slabs: nothing is deducted automatically, HR is warned
  ...[["MN", "Manipur"], ["ML", "Meghalaya"], ["MZ", "Mizoram"], ["PY", "Puducherry"], ["SK", "Sikkim"], ["TR", "Tripura"]].map(([code, name]) => ({ code, name, rules: [], missing: "Slabs not loaded yet: enter PT by hand until they are added." })),
  // no PT
  ...[["AR", "Arunachal Pradesh"], ["GA", "Goa"], ["HR", "Haryana"], ["HP", "Himachal Pradesh"], ["OD", "Odisha", "Repealed from 1 April 2026"], ["RJ", "Rajasthan"], ["UP", "Uttar Pradesh"], ["UK", "Uttarakhand"],
    ["CG", "Chhattisgarh", "Exempt by notification since 2011"], ["AN", "Andaman and Nicobar Islands"], ["CH", "Chandigarh"], ["DN", "Dadra and Nagar Haveli and Daman and Diu"], ["DL", "Delhi"],
    ["JK", "Jammu and Kashmir"], ["LA", "Ladakh"], ["LD", "Lakshadweep"]].map(([code, name, why]) => ({ code, name, rules: [], none: why ?? "No professional tax" })),
];

const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
const ALIAS: Record<string, string> = { orissa: "OD", or: "OD", tg: "TS", ua: "UK", uttaranchal: "UK", pondicherry: "PY", "nct of delhi": "DL", "new delhi": "DL",
  "andaman and nicobar": "AN", "daman and diu": "DN", "dadra and nagar haveli": "DN", chattisgarh: "CG", ct: "CG", tamilnadu: "TN", orrisa: "OD" };
const BY_NAME = new Map(PT_STATES.map((s) => [norm(s.name), s.code]));

/** A branch's state as typed ("KA", "karnataka ", "Tamil Nadu", "Jammu & Kashmir") to the table entry, or undefined. */
export function stateOf(raw?: string | null): StateInfo | undefined {
  if (!raw?.trim()) return undefined;
  const n = norm(raw), up = raw.trim().toUpperCase();
  const code = BY_NAME.get(n) ?? ALIAS[n] ?? up;
  return PT_STATES.find((s) => s.code === code);
}

export function ruleFor(st: StateInfo, m: string): PtRule | undefined {
  if (!st.rules.length) return undefined;
  return [...st.rules].sort((a, b) => b.from.localeCompare(a.from)).find((r) => r.from <= m) ?? [...st.rules].sort((a, b) => a.from.localeCompare(b.from))[0];
}

export const slabAmt = (slabs: Slab[], gross: number) => (slabs.find((s) => s.upto === null || gross <= s.upto) ?? { amt: 0 }).amt;

/** Months of the collection period m falls in, in order. */
function period(cycle: PtRule["cycle"], m: string): string[] {
  if (cycle === "month") return [m];
  const [y, mo] = m.split("-").map(Number);
  const fyStart = mo >= 4 ? y : y - 1;
  const start = cycle === "year" ? { y: fyStart, mo: 4 } : mo >= 4 && mo <= 9 ? { y, mo: 4 } : { y: mo >= 10 ? y : y - 1, mo: 10 };
  const n = cycle === "year" ? 12 : 6;
  return Array.from({ length: n }, (_, i) => { const t = start.mo - 1 + i; return `${start.y + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; });
}
export const fyMonths = (m: string) => period("year", m);

export type PtPrior = { m: string; gross: number; ptax: number; state?: string };
export type PtIn = {
  state?: string | null;   // branch state as typed
  m: string;               // YYYY-MM
  gross: number;           // this month's gross (all of the month's pay)
  gender?: string;         // "f" uses the women's slabs where a state has them
  itPayer?: boolean;       // pays income tax this year (Punjab)
  prior: PtPrior[];        // this employee's earlier slips in the same financial year
  last?: boolean;          // last month of employment: half-yearly / annual tax is settled now
};
export type PtOut = { amt: number; state?: string; why: string; warn?: string; over?: number };

/**
 * PT for one month's pay.
 * - Monthly states: the slab of this month's gross (Feb top-up, women's slabs).
 * - Half-yearly / annual states: the period's slab on its gross (earlier months' actual gross + this month's, with this
 *   month repeated for the months left), collected in equal whole-rupee instalments with the balance in the period's
 *   last month (or the employee's last month): MP's Rs 208 x 11 + Rs 212 falls out of this.  // CA-CONFIRM
 * - Never more than Rs 2,500 in the financial year, across states.
 */
export function ptFor(i: PtIn): PtOut {
  const st = stateOf(i.state);
  if (!i.state?.trim()) return { amt: 0, why: "No state on the branch", warn: "Branch has no state: professional tax not worked out" };
  if (!st) return { amt: 0, why: `Unknown state "${i.state}"`, warn: `State "${i.state}" not recognised: professional tax not worked out` };
  if (st.none) return { amt: 0, state: st.code, why: `${st.name}: ${st.none}` };
  const rule = ruleFor(st, i.m);
  if (!rule) return { amt: 0, state: st.code, why: `${st.name}: slabs not loaded`, warn: `${st.name}: ${st.missing}` };
  if (rule.itOnly && !i.itPayer) return { amt: 0, state: st.code, why: `${st.name}: only income-tax payers pay PT` };

  const slabs = i.gender === "f" && rule.women ? rule.women : rule.slabs;
  const fy = new Set(fyMonths(i.m));
  const room = Math.max(0, PT_YEAR_CAP - i.prior.filter((p) => fy.has(p.m) && p.m !== i.m).reduce((a, p) => a + (p.ptax || 0), 0));
  let amt: number, why: string, over = 0;
  if (rule.cycle === "month") {
    amt = slabAmt(slabs, i.gross);
    if (i.m.endsWith("-02") && rule.feb?.[amt]) amt = rule.feb[amt];
    why = `${st.name}, monthly slab on Rs ${i.gross}`;
  } else {
    const months = period(rule.cycle, i.m);
    const k = months.indexOf(i.m) + 1, n = months.length;
    const inPeriod = i.prior.filter((p) => months.includes(p.m) && p.m !== i.m && (p.state ?? st.code) === st.code);
    const sofar = inPeriod.reduce((a, p) => a + (p.gross || 0), 0) + i.gross;
    const end = k === n || !!i.last;
    const projected = end ? sofar : sofar + i.gross * (n - k);
    const target = slabAmt(slabs, projected);
    const due = end ? target : Math.floor(target / n) * k;
    const paid = inPeriod.reduce((a, p) => a + (p.ptax || 0), 0);
    amt = Math.max(0, due - paid);
    why = `${st.name}, ${rule.cycle === "half" ? "half-year" : "year"} slab Rs ${target} on Rs ${projected}${end ? " (settled this month)" : `, instalment ${k} of ${n}`}`;
    // nothing is refunded automatically: the money has usually been paid to the state already  // CA-CONFIRM
    if (end && paid > due) over = paid - due;
  }
  if (amt > room) { amt = room; why += `; capped at Rs ${PT_YEAR_CAP} a year`; }
  const warn = over ? `${st.name}: Rs ${over} more PT was deducted this ${rule.cycle === "half" ? "half-year" : "year"} than the actual pay needs. Refund or adjust it with your CA.` : rule.verify ? `${st.name}: ${rule.verify}` : undefined;
  return { amt, state: st.code, why, warn, ...(over ? { over } : {}) };
}
