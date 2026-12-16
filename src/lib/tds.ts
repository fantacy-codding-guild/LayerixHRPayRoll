// TDS on salary. Slabs for FY / Tax Year 2026-27 (unchanged from 2025-26): new regime nil to Rs 4L, 5% to 8L, 10% to 12L, 15% to 16L,
// 20% to 20L, 25% to 24L, 30% above; standard deduction Rs 75,000; rebate up to Rs 60,000 for taxable income up to Rs 12L.
// Old regime: nil to Rs 2.5L, 5% to 5L, 20% to 10L, 30% above; standard deduction Rs 50,000; rebate up to Rs 12,500 for income up to Rs 5L.
// 4% cess. Surcharge (income above Rs 50 lakh) is NOT handled. This is an ESTIMATE: have your CA confirm before relying on it.
export type Decl = { regime?: string; d80c?: number; d80d?: number; rent?: number; hli?: number; nps?: number; oth?: number };

const NEW: [number, number][] = [[400000, 0], [800000, 0.05], [1200000, 0.1], [1600000, 0.15], [2000000, 0.2], [2400000, 0.25], [Infinity, 0.3]];
const OLD: [number, number][] = [[250000, 0], [500000, 0.05], [1000000, 0.2], [Infinity, 0.3]];

function slab(income: number, s: [number, number][]) {
  let tax = 0, prev = 0;
  for (const [lim, rate] of s) { if (income > prev) tax += (Math.min(income, lim) - prev) * rate; prev = lim; }
  return tax;
}

export function annualTax(taxable: number, regime: "new" | "old") {
  const t0 = Math.max(0, taxable);
  let t = slab(t0, regime === "new" ? NEW : OLD);
  if (regime === "new") t = t0 <= 1200000 ? Math.max(0, t - 60000) : Math.min(t, t0 - 1200000); // marginal relief just above Rs 12L
  else if (t0 <= 500000) t = Math.max(0, t - 12500);
  return Math.round(t * 1.04);
}

export const monthsLeft = (m: string) => { const mo = Number(m.slice(5, 7)); return mo >= 4 ? 16 - mo : 4 - mo; }; // incl. this month: Apr = 12 ... Mar = 1

export function taxableIncome(i: { annualGross: number; pfYear: number; decl?: Decl; annualHra: number; annualBasic: number; ptYear: number }) {
  const regime: "new" | "old" = i.decl?.regime === "old" ? "old" : "new";
  let ded = regime === "new" ? 75000 : 50000;
  if (regime === "old") {
    const d = i.decl || {};
    const hra = Math.max(0, Math.min(i.annualHra, (d.rent || 0) - 0.1 * i.annualBasic, 0.4 * i.annualBasic));
    ded += Math.min(150000, (d.d80c || 0) + i.pfYear) + Math.min(100000, d.d80d || 0) + hra + Math.min(200000, d.hli || 0) + Math.min(50000, d.nps || 0) + (d.oth || 0) + i.ptYear;
  }
  return { regime, deductions: ded, taxable: Math.max(0, i.annualGross - ded) };
}

export function suggestTds(i: {
  ytdGross: number; ytdTds: number; ytdPf: number; thisGross: number; thisPf: number; left: number;
  decl?: Decl; annualHra: number; annualBasic: number; ptYear: number;
}) {
  const t = taxableIncome({ annualGross: i.ytdGross + i.thisGross * i.left, pfYear: i.ytdPf + i.thisPf * i.left, decl: i.decl, annualHra: i.annualHra, annualBasic: i.annualBasic, ptYear: i.ptYear });
  const tax = annualTax(t.taxable, t.regime);
  return Math.round(Math.max(0, tax - i.ytdTds) / Math.max(1, i.left));
}
