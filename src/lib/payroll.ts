export type Struct = { basic?: number; hra?: number; ta?: number; sp?: number; pf?: boolean; esic?: boolean };

/**
 * Indian payroll maths (all amounts in whole rupees).
 * - Payable days = working days - LOP (casual/medical leave are paid)
 * - PF: employee 12% of PF wage (basic, capped at Rs 15,000 if company.pfCeiling)
 * - Employer PF 12% (EPF 3.67% + EPS 8.33%); admin charges = adminPct % (default 1%) of the earned BASIC salary
 * - ESIC (only if employee flagged and gross <= Rs 21,000): employee 0.75%, employer 3.25%, rounded UP
 */
export function compute(s: Struct, wd: number, lop: number, adv: number, ptax: number, ceiling: boolean, adminPct = 1) {
  const pd = Math.max(0, Math.round((wd - lop) * 10) / 10);
  const f = wd > 0 ? pd / wd : 0;
  const r = (v?: number) => Math.round((v || 0) * f);
  const basic = r(s.basic), hra = r(s.hra), ta = r(s.ta), sp = r(s.sp);
  const gross = basic + hra + ta + sp;
  const pfWage = s.pf === false ? 0 : ceiling ? Math.min(basic, 15000) : basic;
  const pfE = Math.round(pfWage * 0.12);
  const pfR = pfE;
  const adm = Math.round((basic * adminPct) / 100);
  const esiOn = !!s.esic && gross > 0 && gross <= 21000;
  const esiE = esiOn ? Math.ceil(gross * 0.0075) : 0;
  const esiR = esiOn ? Math.ceil(gross * 0.0325) : 0;
  const net = gross - pfE - esiE - ptax - adv;
  const ctc = gross + pfR + esiR + adm;
  return { pd, basic, hra, ta, sp, gross, pfE, esiE, pfR, esiR, adm, net, ctc };
}

export const daysInMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
};

// date (YYYY-MM-DD) on `day` of the month AFTER m
export const nextMonthDate = (m: string, day: number) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const d = new Date(Date.UTC(y, mo, Math.min(day, last)));
  return d.toISOString().slice(0, 10);
};

// Who is paid in month m: active employees with a salary, plus people who left during/after that month
export const payrollFilter = (cid: unknown, m: string, needBasic = true) => ({
  cid,
  role: "emp",
  ...(needBasic ? { basic: { $gt: 0 } } : {}),
  $or: [{ exited: { $ne: true } }, { lwd: { $gte: `${m}-01` } }],
});
