import { Company, Payslip, Req, User } from "./models";
import { fyStartMonth } from "./dates";
import { loanOutstanding } from "./payroll";
import { annualTax } from "./tds";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type Report = { name: string; headers: string[]; rows: (string | number)[][]; warnings: string[]; text?: string };

export const REPORT_TYPES: Record<string, string> = {
  register: "Payroll register", pf: "PF contribution", ecr: "PF ECR file (text)", esic: "ESIC contribution",
  pt: "Professional tax", tds: "TDS on salary", loans: "Loans outstanding",
};

const dmy = (d?: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
const quarter = (m: string) => { const mo = Number(m.slice(5, 7)); return mo >= 4 && mo <= 6 ? "Q1 (Apr-Jun)" : mo <= 9 && mo >= 7 ? "Q2 (Jul-Sep)" : mo >= 10 ? "Q3 (Oct-Dec)" : "Q4 (Jan-Mar)"; };

export async function buildReport(type: string, m: string, cid: unknown): Promise<Report> {
  const co: A = await Company.findById(cid);
  if (type === "loans") {
    const loans = await Req.find({ cid, ty: "loan", st: "paid" }).lean();
    const emps = new Map((await User.find({ _id: { $in: loans.map((l: A) => l.uid) } }).select("name eid").lean()).map((e: A) => [String(e._id), e]));
    const rows = loans.map((l: A) => { const e: A = emps.get(String(l.uid)) ?? {}; return [e.eid ?? "", e.name ?? "", l.d.kind, l.d.amt, l.d.emi, l.d.months, l.d.start ?? "", loanOutstanding(l, m)]; })
      .filter((r: A) => r[7] > 0);
    return { name: `Loans_${m}`, headers: ["Emp ID", "Name", "Kind", "Amount", "EMI", "Months", "First EMI month", "Outstanding"], rows, warnings: [] };
  }

  const slips: A[] = await Payslip.find({ cid, m }).lean();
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
      const epfW = co?.pfCeiling === false ? s.basic : Math.min(s.basic, 15000);
      const epsW = Math.min(s.basic, 15000);
      const eps = Math.round(epsW * 0.0833);
      rows.push([e.uan, String(e.name).toUpperCase(), s.gross, epfW, epsW, epsW, s.pfE, eps, s.pfR - eps, n(s.lop), 0]);
    }
    const headers = ["UAN", "Member name", "Gross wages", "EPF wages", "EPS wages", "EDLI wages", "EPF contribution (EE)", "EPS contribution (ER)", "EPF-EPS difference (ER)", "NCP days", "Refund of advances"];
    // EPFO ECR text format: one member per line, fields separated by #~#. Validate it on the EPFO portal before filing.
    return { name: `ECR_${m}`, headers, rows, warnings, text: rows.map((r) => r.join("#~#")).join("\n") };
  }

  if (type === "esic") {
    const rows: (string | number)[][] = [];
    for (const { s, e } of list) {
      if (!(s.esiE > 0)) continue;
      if (!e.esicNo) warnings.push(`${e.name} (${e.eid}) has no ESIC number`);
      rows.push([e.esicNo ?? "", e.name, Math.ceil(s.pd), s.gross, 0, e.exited && e.lwd && e.lwd.startsWith(m) ? dmy(e.lwd) : "", n(s.esiE), n(s.esiR)]);
    }
    return { name: `ESIC_${m}`, headers: ["IP Number", "IP Name", "No of days", "Total monthly wages", "Reason code for zero working days", "Last working day", "Employee contribution", "Employer contribution"], rows, warnings };
  }

  if (type === "pt") {
    const rows = list.filter(({ s }) => n(s.ptax) > 0).map(({ s, e }) => [e.eid ?? "", e.name, s.gross, s.ptax]);
    const total = rows.reduce((a, r) => a + Number(r[3]), 0);
    if (rows.length) rows.push(["", "TOTAL", "", total]);
    return { name: `Professional_tax_${m}`, headers: ["Emp ID", "Name", "Gross", "Professional tax"], rows, warnings };
  }

  if (type === "tds") {
    const fy = await Payslip.find({ cid, m: { $gte: fyStartMonth(m), $lte: m } }).select("uid tds").lean();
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
