import { mergeMonth } from "./periods";
import { Challan, Company, Payslip, Req, User } from "./models";
import { fyStartMonth } from "./dates";
import { loanOutstanding } from "./payroll";
import { annualTax } from "./tds";
import { codeWages, gratuityRates, pfRates, serviceYears, statutoryBonus } from "./statrates";
import { daysInMonth } from "./payroll";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type Report = { name: string; headers: string[]; rows: (string | number)[][]; warnings: string[]; text?: string };

export const REPORT_TYPES: Record<string, string> = {
  register: "Payroll register", pf: "PF contribution", ecr: "PF ECR file (text)", esic: "ESIC contribution",
  pt: "Professional tax", tds: "TDS on salary", loans: "Loans outstanding",
  lwf: "Labour Welfare Fund", tds24q: "Form 24Q data (quarter)", bonus: "Statutory bonus (year to date)", gratuity: "Gratuity provision",
};

const dmy = (d?: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
const quarter = (m: string) => { const mo = Number(m.slice(5, 7)); return mo >= 4 && mo <= 6 ? "Q1 (Apr-Jun)" : mo <= 9 && mo >= 7 ? "Q2 (Jul-Sep)" : mo >= 10 ? "Q3 (Oct-Dec)" : "Q4 (Jan-Mar)"; };

/** `uids`: limit the report to these employees (null = the whole company). */
export async function buildReport(type: string, m: string, cid: unknown, uids: unknown[] | null = null): Promise<Report> {
  const who = uids ? { uid: { $in: uids } } : {};
  const co: A = await Company.findById(cid);
  if (type === "loans") {
    const loans = await Req.find({ cid, ...who, ty: "loan", st: "paid" }).lean();
    const emps = new Map((await User.find({ _id: { $in: loans.map((l: A) => l.uid) } }).select("name eid").lean()).map((e: A) => [String(e._id), e]));
    const rows = loans.map((l: A) => { const e: A = emps.get(String(l.uid)) ?? {}; return [e.eid ?? "", e.name ?? "", l.d.kind, l.d.amt, l.d.emi, l.d.months, l.d.start ?? "", loanOutstanding(l, m)]; })
      .filter((r: A) => r[7] > 0);
    return { name: `Loans_${m}`, headers: ["Emp ID", "Name", "Kind", "Amount", "EMI", "Months", "First EMI month", "Outstanding"], rows, warnings: [] };
  }

  const slips: A[] = mergeMonth(await Payslip.find({ cid, ...who, m }).lean()); // weekly / twice-monthly pay: one row a month
  const emps = new Map((await User.find({ _id: { $in: slips.map((s) => s.uid) } })).map((e: A) => [String(e._id), e]));
  const warnings: string[] = [];
  const list = slips.map((s) => ({ s, e: emps.get(String(s.uid)) as A })).filter((x) => x.e)
    .sort((a, b) => String(a.e.eid).localeCompare(String(b.e.eid), undefined, { numeric: true }));
  const n = (v: unknown) => Number(v) || 0;

  if (type === "register") {
    const rows = list.map(({ s, e }) => [e.eid ?? "", e.name, e.dept ?? "", s.wd, n(s.lop), n(s.cl), n(s.ml), s.pd, s.basic, s.hra, s.ta, s.sp, n(s.exE), s.gross,
      s.pfE, n(s.esiE), n(s.ptax), n(s.tds), n(s.emi), n(s.adv), n(s.exD), s.net, s.pfR, n(s.esiR), s.adm, s.ctc, s.pub ? "Published" : "Draft"]);
    return { name: `Payroll_register_${m}`, headers: ["Emp ID", "Name", "Department", "Working days", "LOP", "CL", "ML", "Payable days", "Basic", "HRA", "Travel", "Special", "Other earnings",
      "Gross", "PF (employee)", "ESIC (employee)", "Professional tax", "TDS", "Loan EMI", "Advance", "Other deductions", "Net pay", "PF (employer)", "ESIC (employer)", "Admin charges", "CTC", "Status"], rows, warnings };
  }

  if (type === "pf" || type === "ecr") {
    const rows: (string | number)[][] = [];
    for (const { s, e } of list) {
      if (!(s.pfE > 0)) continue;
      if (!e.uan) { warnings.push(`${e.name} (${e.eid}) has no UAN`); continue; }
      // the PF wages the payslip used (Code wages, ceiling); EPS and EDLI never above the month's ceiling
      const ceil = pfRates(m).wageCeiling;
      const epfW = s.pfW ?? (co?.pfCeiling === false ? s.basic : Math.min(s.basic, ceil));
      const epsW = Math.min(epfW, ceil);
      const eps = Math.round(epsW * 0.0833);
      rows.push([e.uan, String(e.name).toUpperCase(), s.gross, epfW, epsW, epsW, s.pfE, eps, s.pfR - eps, n(s.lop), 0]);
    }
    const headers = ["UAN", "Member name", "Gross wages", "EPF wages", "EPS wages", "EDLI wages", "EPF contribution (EE)", "EPS contribution (ER)", "EPF-EPS difference (ER)", "NCP days", "Refund of advances"];
    if (type === "pf") {
      // the contribution sheet also shows the employer's admin and EDLI charges (never in the ECR file itself)
      const charges = list.filter(({ s, e }) => s.pfE > 0 && e.uan);
      charges.forEach(({ s }, i) => rows[i].push(n(s.adm), n(s.edli)));
      const sum = (k: string) => charges.reduce((a, { s }) => a + n(s[k]), 0);
      rows.push(["", "TOTAL", "", "", "", "", sum("pfE"), "", "", "", "", sum("adm"), sum("edli")]);
      return { name: `PF_${m}`, headers: [...headers, "Admin charges (ER)", "EDLI (ER)"], rows, warnings };
    }
    // EPFO ECR text format: one member per line, fields separated by #~#. Validate it on the EPFO portal before filing.
    return { name: `ECR_${m}`, headers, rows, warnings, text: rows.map((r) => r.join("#~#")).join("\n") };
  }

  if (type === "esic") {
    const rows: (string | number)[][] = [];
    for (const { s, e } of list) {
      if (!(s.esiE > 0)) continue;
      if (!e.esicNo) warnings.push(`${e.name} (${e.eid}) has no ESIC number`);
      rows.push([e.esicNo ?? "", e.name, Math.ceil(s.pd), s.esiW || s.gross, 0, e.exited && e.lwd && e.lwd.startsWith(m) ? dmy(e.lwd) : "", n(s.esiE), n(s.esiR)]);
    }
    return { name: `ESIC_${m}`, headers: ["IP Number", "IP Name", "No of days", "Total monthly wages", "Reason code for zero working days", "Last working day", "Employee contribution", "Employer contribution"], rows, warnings };
  }

  if (type === "pt") {
    // PT is paid to each state separately: group by the state the slip was worked out for
    for (const { s, e } of list) if (s.ptWarn && !s.ptManual) warnings.push(`${e.name} (${e.eid}): ${s.ptWarn}`);
    const by = new Map<string, A[]>();
    for (const x of list.filter(({ s }) => n(s.ptax) > 0)) { const k = x.s.ptState || "Not recorded"; (by.get(k) ?? by.set(k, []).get(k)!).push(x); }
    const rows: (string | number)[][] = [];
    let total = 0;
    for (const [st, xs] of [...by.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      for (const { s, e } of xs) rows.push([st, e.eid ?? "", e.name, s.gross, n(s.ptax), s.ptManual ? "Entered by hand" : "Automatic"]);
      const sub = xs.reduce((a, { s }) => a + n(s.ptax), 0);
      total += sub;
      rows.push([st, "", `Total ${st}`, "", sub, ""]);
    }
    if (rows.length) rows.push(["", "", "TOTAL", "", total, ""]);
    return { name: `Professional_tax_${m}`, headers: ["State", "Emp ID", "Name", "Gross", "Professional tax", "How"], rows, warnings: [...new Set(warnings)] };
  }

  if (type === "lwf") {
    const rows: (string | number)[][] = list.filter(({ s }) => n(s.lwfE) + n(s.lwfR) > 0).map(({ s, e }) => [s.lwfState ?? "", e.eid ?? "", e.name, s.gross, n(s.lwfE), n(s.lwfR), n(s.lwfE) + n(s.lwfR)]);
    if (rows.length) rows.push(["", "", "TOTAL", "", rows.reduce((a, r) => a + Number(r[4]), 0), rows.reduce((a, r) => a + Number(r[5]), 0), rows.reduce((a, r) => a + Number(r[6]), 0)]);
    return { name: `LWF_${m}`, headers: ["State", "Emp ID", "Name", "Gross", "Employee share", "Employer share", "Total to deposit"], rows, warnings: rows.length ? ["LWF rates are not from a client guide: confirm with your CA before depositing."] : [] };
  }

  if (type === "tds24q") {
    // the quarter m falls in: one row per employee per month, with the challan that month's TDS went in
    const mo = Number(m.slice(5, 7)), y = Number(m.slice(0, 4));
    const q0 = mo >= 4 ? Math.floor((mo - 4) / 3) * 3 + 4 : 1;
    const months = [0, 1, 2].map((i) => `${y}-${String(q0 + i).padStart(2, "0")}`);
    const qs: A[] = await Payslip.find({ cid, ...who, m: { $in: months }, tds: { $gt: 0 } }).lean();
    const people = new Map((await User.find({ _id: { $in: qs.map((x) => x.uid) } }).select("name eid pan").lean()).map((e: A) => [String(e._id), e]));
    const ch: A[] = await Challan.find({ cid, m: { $in: months } }).lean();
    const rows: (string | number)[][] = [];
    for (const mm of months) {
      const slipsM = qs.filter((x) => x.m === mm);
      if (!slipsM.length) continue;
      const due = slipsM.reduce((a, x) => a + n(x.tds), 0), paid = ch.filter((c) => c.m === mm).reduce((a, c) => a + n(c.amt), 0);
      const c = ch.find((x) => x.m === mm);
      if (uids) { /* challans are deposited for the whole company, so they can't be compared with some branches' TDS */ }
      else if (!c) warnings.push(`${mm}: no challan recorded for TDS of Rs ${due}`);
      else if (paid !== due) warnings.push(`${mm}: challans total Rs ${paid} but TDS deducted is Rs ${due}`);
      for (const x of slipsM) {
        const e: A = people.get(String(x.uid)) ?? {};
        if (!e.pan) warnings.push(`${e.name ?? "?"} (${e.eid ?? "-"}) has no PAN`);
        rows.push([e.pan ?? "PANNOTAVBL", e.name ?? "", mm, x.gross, n(x.tds), dmy(x.payDate), c?.bsr ?? "", c?.no ?? "", dmy(c?.date)]);
      }
    }
    return { name: `Form24Q_${months[0]}_to_${months[2]}`, headers: ["PAN", "Name", "Month", "Amount paid", "TDS deducted", "Date of payment", "BSR code", "Challan serial no", "Date of deposit"], rows, warnings: [...new Set(warnings)] };
  }

  if (type === "bonus") {
    const fy: A[] = await Payslip.find({ cid, ...who, m: { $gte: fyStartMonth(m), $lte: m } }).select("uid m basic pd").lean();
    const by = new Map<string, A[]>();
    for (const x of fy) (by.get(String(x.uid)) ?? by.set(String(x.uid), []).get(String(x.uid))!).push(x);
    const people = new Map((await User.find({ _id: { $in: [...by.keys()] } }).select("name eid").lean()).map((e: A) => [String(e._id), e]));
    const rows: (string | number)[][] = [];
    for (const [uid, xs] of by) {
      const e: A = people.get(uid) ?? {};
      const b = statutoryBonus(xs.sort((a, b) => a.m.localeCompare(b.m)).map((x) => ({ m: x.m, wage: n(x.basic), days: Math.ceil(n(x.pd)) })), co?.bonusPct ?? 8.33, co?.minWage ?? 0);
      if (b.amt > 0) rows.push([e.eid ?? "", e.name ?? "", xs.length, b.amt, b.why]);
    }
    rows.sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
    if (rows.length) rows.push(["", "TOTAL", "", rows.reduce((a, r) => a + Number(r[3]), 0), ""]);
    return { name: `Bonus_${fyStartMonth(m)}_to_${m}`, headers: ["Emp ID", "Name", "Months", "Bonus", "How"], rows, warnings: ["Payment of Bonus Act: payable within 8 months of the year end. Confirm the % and the minimum wage with your CA."] };
  }

  if (type === "gratuity") {
    const end = `${m}-${String(daysInMonth(m)).padStart(2, "0")}`, r = gratuityRates(m);
    const emps: A[] = await User.find({ cid, ...(uids ? { _id: { $in: uids } } : {}), role: "emp", del: { $ne: true }, exited: { $ne: true }, basic: { $gt: 0 } }).select("name eid doj basic hra ta sp").lean();
    const rows: (string | number)[][] = emps.filter((e) => e.doj && e.doj <= end).map((e) => {
      const sv = serviceYears(e.doj, end);
      const wage = codeWages(e, m, !!co?.pfSp); // as in the full and final settlement and the salary breakup
      const liability = Math.min(r.cap, Math.round((wage * r.days * sv.counted) / r.divisor));
      return [e.eid ?? "", e.name, e.doj, `${sv.years}y ${sv.months}m`, wage, liability, Math.round((wage * r.provisionPct) / 100), sv.years >= r.minYears ? "Yes" : "Not yet"];
    });
    if (rows.length) rows.push(["", "TOTAL", "", "", "", rows.reduce((a, x) => a + Number(x[5]), 0), rows.reduce((a, x) => a + Number(x[6]), 0), ""]);
    return { name: `Gratuity_provision_${m}`, headers: ["Emp ID", "Name", "Joined", "Service", "Wages", "Liability to date", "Monthly provision (4.81%)", "Eligible (5 years)"], rows, warnings: ["For accounts: an actuarial valuation (AS 15 / Ind AS 19) may be required instead of this simple estimate."] };
  }

  if (type === "tds") {
    const fy = await Payslip.find({ cid, ...who, m: { $gte: fyStartMonth(m), $lte: m } }).select("uid tds").lean();
    const ytd = new Map<string, number>();
    for (const r of fy as A[]) ytd.set(String(r.uid), (ytd.get(String(r.uid)) ?? 0) + n(r.tds));
    const rows = list.map(({ s, e }) => {
      if (!e.pan) warnings.push(`${e.name} (${e.eid}) has no PAN (TDS at a higher rate may apply)`);
      return [e.eid ?? "", e.name, e.pan ?? "", e.tax?.regime === "old" ? "Old" : "New", s.gross, n(s.tds), ytd.get(String(s.uid)) ?? 0, quarter(m)];
    });
    return { name: `TDS_${m}`, headers: ["Emp ID", "Name", "PAN", "Regime", "Gross (month)", "TDS (month)", "TDS (year to date)", "Quarter"], rows, warnings };
  }
  throw new Error("Unknown report");
}

export { annualTax };
