/**
 * Pay periods (Phase 5, F25). Monthly is one period; "semi" is 1st-15th and 16th-end; weekly is Monday-Sunday, cut at
 * the month's edges so that every period sits inside one calendar month (PF, ESIC, PT and TDS are assessed per month).
 * Pure module, unit-tested.
 */
import { monthDays } from "./dates.ts";

const daysInMonth = (m: string) => monthDays(m).length;

export type Freq = "monthly" | "semi" | "weekly";
export type Period = { ps: string; pe: string; n: number; of: number; last: boolean; days: number };
export const FREQ_LABEL: Record<Freq, string> = { monthly: "Monthly", semi: "Twice a month (1st-15th, 16th-end)", weekly: "Weekly (Monday to Sunday)" };

const iso = (y: number, mo: number, d: number) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function periodsOf(m: string, freq: Freq = "monthly"): Period[] {
  const [y, mo] = m.split("-").map(Number);
  const end = daysInMonth(m);
  let cuts: [number, number][];
  if (freq === "semi") cuts = [[1, 15], [16, end]];
  else if (freq === "weekly") {
    cuts = [];
    let a = 1;
    for (let d = 1; d <= end; d++) {
      const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0 = Sunday ends a week
      if (dow === 0 || d === end) { cuts.push([a, d]); a = d + 1; }
    }
  } else cuts = [[1, end]];
  return cuts.map(([a, b], i) => ({ ps: iso(y, mo, a), pe: iso(y, mo, b), n: i + 1, of: cuts.length, last: i === cuts.length - 1, days: b - a + 1 }));
}

export const periodLabel = (p: { ps?: string; pe?: string }, m: string) =>
  !p.ps || (p.ps.endsWith("-01") && p.pe === iso(+m.slice(0, 4), +m.slice(5, 7), daysInMonth(m))) ? "" : `${+p.ps.slice(8, 10)}-${+(p.pe ?? "").slice(8, 10)}`;

const SUM = ["basic", "hra", "ta", "sp", "gross", "pfE", "esiE", "pfR", "esiR", "adm", "edli", "ptax", "tds", "emi", "adv", "exE", "exD", "net", "ctc",
  "lwfE", "lwfR", "otAmt", "otHrs", "pd", "cl", "ml", "pfW", "esiW"] as const;

/**
 * One row per person for the month: a person paid weekly or twice a month has several slips, and PF / ESIC / PT / LWF /
 * TDS returns are filed per calendar month. Amounts add up; loss-of-pay days are the month's days not paid for.
 * The last period's slip gives the rest (state, status). Monthly slips pass through unchanged.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mergeMonth<T extends Record<string, any>>(slips: T[]): T[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const by = new Map<string, any[]>();
  for (const s of slips) { const k = `${String(s.uid?._id ?? s.uid)}|${s.m}`; by.set(k, [...(by.get(k) ?? []), s]); }
  return [...by.values()].map((g) => {
    if (g.length === 1) return g[0];
    g.sort((a, b) => String(a.ps).localeCompare(String(b.ps)));
    const out = { ...g[g.length - 1], ps: undefined, pe: undefined, periods: g.length, pub: g.every((s) => s.pub) };
    for (const k of SUM) out[k] = g.reduce((a, s) => a + (Number(s[k]) || 0), 0);
    out.lop = Math.max(0, (Number(out.wd) || 0) - out.pd);
    return out as T;
  });
}
