import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { annualTax, taxableIncome } from "./tds";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const clean = (v: unknown) => String(v ?? "").replace(/[^\x20-\x7E]/g, "?");
const amt = (n?: number) => (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mon = (m: string) => new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

/**
 * Annual salary and TDS summary for one financial year. NOT the statutory certificate: for 2026-27 onwards the official
 * certificate is Form 130 (earlier years Form 16), issued from TRACES after the employer files the TDS return.
 */
export async function annualPdf(emp: A, co: A, fy: string, slips: A[], decl: A) {
  const pdf = await PDFDocument.create();
  const pg = pdf.addPage([595.28, 841.89]);
  const F = await pdf.embedFont(StandardFonts.Helvetica), B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = 40, W = 515;
  let y = 800;
  const T = (x: number, v: unknown, o: { b?: boolean; s?: number; r?: boolean; c?: ReturnType<typeof rgb> } = {}) => {
    const t = clean(v), f = o.b ? B : F, s = o.s ?? 9;
    pg.drawText(t, { x: o.r ? x - f.widthOfTextAtSize(t, s) : x, y, font: f, size: s, color: o.c ?? rgb(0, 0, 0) });
  };
  const line = () => pg.drawLine({ start: { x: L, y: y - 4 }, end: { x: L + W, y: y - 4 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });

  T(L, String(co?.name || "").toUpperCase(), { b: true, s: 13 }); y -= 14;
  T(L, [co?.address, co?.state].filter(Boolean).join(", "), { s: 8.5, c: rgb(0.35, 0.35, 0.35) }); y -= 11;
  T(L, [co?.pan && `PAN ${co.pan}`, co?.tan && `TAN ${co.tan}`].filter(Boolean).join("   |   "), { s: 8.5, c: rgb(0.35, 0.35, 0.35) }); y -= 24;
  T(L, `ANNUAL SALARY AND TDS STATEMENT, FINANCIAL YEAR ${fy}`, { b: true, s: 11 }); y -= 18;
  T(L, `Employee: ${emp.name} (${emp.eid || "-"})`, { b: true }); T(L + 300, `PAN: ${emp.pan || "-"}`); y -= 12;
  T(L, `Designation: ${emp.desig || "-"}`); T(L + 300, `Tax regime used: ${decl?.regime === "old" ? "Old" : "New"}`); y -= 22;

  const cols = [L, L + 90, L + 190, L + 270, L + 340, L + 420, L + W];
  ["Month", "Gross", "PF", "Prof. tax", "TDS", "Net pay"].forEach((h, i) => { y += 0; T(i === 0 ? cols[0] : cols[i + 1] - 4, h, { b: true, r: i > 0 }); });
  line(); y -= 14;
  const sum = { gross: 0, pf: 0, pt: 0, tds: 0, net: 0 };
  for (const s of slips) {
    T(cols[0], mon(s.m)); T(cols[2] - 4, amt(s.gross), { r: true }); T(cols[3] - 4, amt(s.pfE), { r: true }); T(cols[4] - 4, amt(s.ptax), { r: true });
    T(cols[5] - 4, amt(s.tds), { r: true }); T(cols[6] - 4, amt(s.net), { r: true });
    sum.gross += s.gross || 0; sum.pf += s.pfE || 0; sum.pt += s.ptax || 0; sum.tds += s.tds || 0; sum.net += s.net || 0; y -= 13;
  }
  line(); y -= 12;
  T(cols[0], "Total", { b: true }); T(cols[2] - 4, amt(sum.gross), { b: true, r: true }); T(cols[3] - 4, amt(sum.pf), { b: true, r: true }); T(cols[4] - 4, amt(sum.pt), { b: true, r: true });
  T(cols[5] - 4, amt(sum.tds), { b: true, r: true }); T(cols[6] - 4, amt(sum.net), { b: true, r: true }); y -= 28;

  const t = taxableIncome({ annualGross: sum.gross, pfYear: sum.pf, decl, annualHra: (emp.hra || 0) * 12, annualBasic: (emp.basic || 0) * 12, ptYear: sum.pt });
  const tax = annualTax(t.taxable, t.regime);
  T(L, "Estimated tax computation", { b: true, s: 10 }); y -= 16;
  const row = (k: string, v: string) => { T(L, k); T(L + 330, v, { r: true }); y -= 13; };
  row("Gross salary for the year", amt(sum.gross));
  row("Less: standard deduction and eligible deductions", amt(t.deductions));
  row("Estimated taxable income", amt(t.taxable));
  row("Estimated tax with 4% cess", amt(tax));
  row("TDS deducted by the employer", amt(sum.tds));
  y -= 14;
  const note = [
    "This is a summary prepared from payroll records, not the statutory TDS certificate. For tax year 2026-27 onwards the official",
    "certificate for salary is Form 130 (Form 16 for earlier years). The employer issues it from TRACES after filing the quarterly TDS",
    "return, and it carries the challan details this statement does not. The estimate above ignores surcharge and income from other",
    "sources. Use it to plan and cross-check; confirm figures with your tax advisor before filing your return.",
  ];
  note.forEach((n) => { T(L, n, { s: 7.8, c: rgb(0.4, 0.4, 0.4) }); y -= 10; });
  return pdf.save();
}
