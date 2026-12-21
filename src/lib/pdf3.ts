import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { rupeesInWords } from "./words";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const clean = (v: unknown) => String(v ?? "").replace(/[^\x20-\x7E]/g, "?");
const amt = (n?: number) => (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (s?: string) => (s ? new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** Full and final settlement statement (A4). */
export async function fnfPdf(co: A, e: A, f: A) {
  const pdf = await PDFDocument.create();
  const pg = pdf.addPage([595.28, 841.89]);
  const F = await pdf.embedFont(StandardFonts.Helvetica), B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = 48, R = 547;
  let y = 790;
  const t = (x: number, v: unknown, o: { b?: boolean; s?: number; r?: boolean; c?: ReturnType<typeof rgb> } = {}) => {
    const f = o.b ? B : F, s = o.s ?? 10, txt = clean(v);
    pg.drawText(txt, { x: o.r ? x - f.widthOfTextAtSize(txt, s) : x, y, size: s, font: f, color: o.c ?? rgb(0, 0, 0) });
  };
  const rule = () => { pg.drawLine({ start: { x: L, y: y - 6 }, end: { x: R, y: y - 6 }, thickness: 0.6, color: rgb(0.6, 0.6, 0.6) }); };
  t(L, co.name, { b: true, s: 15 }); y -= 16;
  if (co.address) { t(L, co.address, { s: 9, c: rgb(0.35, 0.35, 0.35) }); y -= 14; }
  y -= 12; t(L, "Full and final settlement", { b: true, s: 13 }); y -= 24;
  for (const [k, v] of [["Employee", `${e.name}${e.eid ? ` (${e.eid})` : ""}`], ["Designation", e.desig ?? ""], ["Date of joining", dt(e.doj)], ["Last working day", dt(e.lwd)], ["Final payslip", f.m]]) {
    t(L, k, { s: 9.5, c: rgb(0.35, 0.35, 0.35) }); t(L + 130, v); y -= 15;
  }
  y -= 10; t(L, "Item", { b: true }); t(R - 110, "Earnings", { b: true, r: true }); t(R, "Deductions", { b: true, r: true }); rule(); y -= 20;
  for (const l of f.lines ?? []) {
    t(L, l.n); t(l.t === "e" ? R - 110 : R, amt(l.a), { r: true }); y -= 12;
    if (l.why) { t(L + 10, l.why, { s: 8, c: rgb(0.45, 0.45, 0.45) }); y -= 14; } else y -= 4;
  }
  rule(); y -= 18;
  t(L, "Total", { b: true }); t(R - 110, amt(f.earn), { b: true, r: true }); t(R, amt(f.ded), { b: true, r: true }); y -= 22;
  t(L, `Net settlement: Rs ${amt(f.net)}`, { b: true, s: 12 }); y -= 15;
  t(L, rupeesInWords(Math.max(0, Math.round(f.net))), { s: 9, c: rgb(0.35, 0.35, 0.35) }); y -= 14;
  t(L, "Paid with the final month's salary, together with that month's earned pay.", { s: 9, c: rgb(0.35, 0.35, 0.35) }); y -= 40;
  t(L, `Prepared by ${f.bn ?? ""}`, { s: 9 }); t(R, f.okBn ? `Approved by ${f.okBn} on ${dt(new Date(f.okAt).toISOString().slice(0, 10))}` : "Not yet approved", { s: 9, r: true }); y -= 50;
  t(L, "Employee's acceptance: ______________________", { s: 9 }); t(R, "Date: ____________", { s: 9, r: true });
  return Buffer.from(await pdf.save());
}
