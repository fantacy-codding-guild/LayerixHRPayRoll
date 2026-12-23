import { PDFDocument, PDFFont, StandardFonts, rgb } from "pdf-lib";
import { rupeesInWords } from "./words";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const clean = (v: unknown) => String(v ?? "").replace(/[^\x20-\x7E]/g, "?"); // Helvetica has no Rs symbol / Indic script
const amt = (n?: number) => (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (s?: string) =>
  s ? new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "";
const mon = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Half-page (A5 landscape = half of A4) payslip: logo header, employee grid, earnings/deductions with YTD,
 * net pay in words, employer contribution and pay/PF status.
 */
export async function slipPdf(s: R, e: R, c: R, ytd: R, logoBytes?: Uint8Array | null) {
  const PW = 595.28, PH = 419.53;
  const pdf = await PDFDocument.create();
  const pg = pdf.addPage([PW, PH]);
  const F = await pdf.embedFont(StandardFonts.Helvetica);
  const B = await pdf.embedFont(StandardFonts.HelveticaBold);

  const L = 24, W = PW - 48, RH = 14;
  // shaded bands: the company's brand colour (Phase 7.5) mixed 90% with white; the default teal gives the old tint
  const hex = /^#[0-9a-f]{6}$/i.test(String(c.brandColor ?? "")) ? String(c.brandColor) : "#014098";
  const [sr, sg, sb] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * 0.9) / 255);
  const ink = rgb(0, 0, 0), line = rgb(0.25, 0.25, 0.25), shade = rgb(sr, sg, sb), grey = rgb(0.38, 0.38, 0.38);
  let y = PH - 24; // top edge of the next row, moves downward

  const fit = (v: unknown, f: PDFFont, size: number, maxW: number) => {
    let t = clean(v);
    if (f.widthOfTextAtSize(t, size) <= maxW) return t;
    while (t.length > 1 && f.widthOfTextAtSize(t + "..", size) > maxW) t = t.slice(0, -1);
    return t + "..";
  };
  const text = (x: number, base: number, v: unknown, bold = false, size = 7.4, maxW = 400, color = ink) => {
    const f = bold ? B : F;
    pg.drawText(fit(v, f, size, maxW), { x, y: base, font: f, size, color });
  };
  const right = (xr: number, base: number, v: unknown, bold = false, size = 7.4) => {
    const t = clean(v), f = bold ? B : F;
    pg.drawText(t, { x: xr - f.widthOfTextAtSize(t, size), y: base, font: f, size });
  };
  const rect = (top: number, h: number, fill = false) =>
    pg.drawRectangle({ x: L, y: top - h, width: W, height: h, borderColor: line, borderWidth: 0.5, ...(fill ? { color: shade } : {}) });
  const vl = (x: number, top: number, h: number) =>
    pg.drawLine({ start: { x, y: top }, end: { x, y: top - h }, thickness: 0.5, color: line });

  // ---- header: logo + company ----
  const HH = 58;
  rect(y, HH);
  let img;
  if (logoBytes) {
    try { img = await pdf.embedPng(logoBytes); }
    catch { try { img = await pdf.embedJpg(logoBytes); } catch { /* no logo */ } }
  }
  let tx = L + 10;
  if (img) {
    const hh = Math.min((118 * img.height) / img.width, HH - 10);
    const ww = (hh * img.width) / img.height;
    pg.drawImage(img, { x: L + 8, y: y - HH / 2 - hh / 2, width: ww, height: hh });
    tx = L + 8 + ww + 16;
  }
  const maxW = L + W - tx - 8;
  text(tx, y - 16, String(c.name || "").toUpperCase(), true, 11, maxW);
  const addr = [c.address, [c.state, c.pincode].filter(Boolean).join(" - ")].filter(Boolean).join(", ");
  const ids1 = [c.cin && "CIN: " + c.cin, c.gstin && "GSTIN: " + c.gstin].filter(Boolean).join("   |   ");
  const ids2 = [c.pan && "PAN: " + c.pan, c.tan && "TAN: " + c.tan, c.pfRegNo && "PF Code: " + c.pfRegNo, c.esicRegNo && "ESIC: " + c.esicRegNo]
    .filter(Boolean).join("   |   ");
  [addr, ids1, ids2].filter(Boolean).slice(0, 3).forEach((t, i) => text(tx, y - 30 - i * 10.5, t, false, 7.3, maxW, grey));
  y -= HH;

  // ---- title ----
  rect(y, 16, true);
  const title = s.ps ? `PAYSLIP FOR ${clean(s.ps)} TO ${clean(s.pe)} (PERIOD ${s.pn} OF ${s.pof}, ${mon(s.m).toUpperCase()})` : "PAYSLIP FOR THE MONTH OF " + mon(s.m).toUpperCase();
  pg.drawText(title, { x: L + (W - B.widthOfTextAtSize(title, 9)) / 2, y: y - 11.5, font: B, size: 9 });
  y -= 16;

  // ---- employee grid (3 label/value pairs per row) ----
  const grid: [string, unknown][][] = [
    [["Emp Code", e.eid], ["Emp Name", e.name], ["UAN", e.uan]],
    [["Department", e.dept], ["Designation", e.desig], ["PF No", e.pfNo]],
    [["Location", e.loc], ["Date of Joining", dt(e.doj)], ["ESI No", e.esicNo]],
    [["Date of Birth", dt(e.dob)], ["Bank A/c No", e.acc], ["PAN", e.pan]],
    [["Bank Name", e.bank], ["IFSC Code", e.ifsc], ["Aadhaar", e.aadhaar4 ? "XXXX XXXX " + e.aadhaar4 : ""]],
  ];
  const colW = W / 3, LW = 62;
  for (const row of grid) {
    rect(y, RH);
    row.forEach((p, i) => {
      const x = L + i * colW;
      if (i) vl(x, y, RH);
      text(x + 4, y - 9.8, p[0], false, 6.8, LW - 2, grey);
      text(x + 4 + LW, y - 9.8, p[1], true, 7.4, colW - LW - 8);
    });
    y -= RH;
  }

  // ---- attendance strip ----
  const att: [string, unknown][] = [["Working Days", s.wd], ["LOP Days", s.lop || 0], ["Casual Leave", s.cl || 0], ["Medical Leave", s.ml || 0], ["Payable Days", s.pd]];
  const aw = W / att.length;
  rect(y, RH, true);
  att.forEach((p, i) => {
    const x = L + i * aw;
    if (i) vl(x, y, RH);
    text(x + 4, y - 9.8, p[0], false, 6.8, aw - 30, grey);
    right(x + aw - 5, y - 9.8, p[1], true);
  });
  y -= RH;

  // ---- earnings | deductions with YTD ----
  const half = W / 2, cL = 113, cA = 80, hx = L + half;
  const head = (x0: number, a: string) => {
    text(x0 + 4, y - 9.8, a, true, 7.6);
    right(x0 + cL + cA - 4, y - 9.8, "Amount", true, 7.2);
    right(x0 + half - 4, y - 9.8, "YTD", true, 7.2);
  };
  const lines = (top: number, h: number) =>
    [hx, L + cL, L + cL + cA, hx + cL, hx + cL + cA].forEach((x) => vl(x, top, h));
  rect(y, RH, true); lines(y, RH);
  head(L, "Earnings"); head(hx, "Deductions");
  y -= RH;

  const earn: [string, number, number | null][] = [
    ["Basic", s.basic, ytd.basic], ["House Rent Allowance", s.hra, ytd.hra],
    ["Travel Allowance", s.ta, ytd.ta], ["Special Allowance", s.sp, ytd.sp],
  ];
  // components, then arrears and full-and-final lines (half-page slip: the first few of each)
  const exOf = (t: string) => [...(s.ex ?? []), ...(s.adj ?? [])].filter((x: A) => x.t === t).slice(0, 6);
  if (s.otAmt > 0) earn.push([`Overtime (${s.otHrs} h)`, s.otAmt, null]);
  for (const x of exOf("e")) earn.push([x.n, x.a, null as unknown as number]);
  const ded: [string, number, number | null][] = [["Provident Fund", s.pfE, ytd.pfE]];
  if (s.esiE > 0 || ytd.esiE > 0) ded.push(["ESIC", s.esiE, ytd.esiE]);
  if (s.ptax > 0 || ytd.ptax > 0) ded.push(["Professional Tax", s.ptax, ytd.ptax]);
  if (s.lwfE > 0) ded.push(["Labour Welfare Fund", s.lwfE, null]);
  ded.push(["Advance Recovery", s.adv || 0, ytd.adv]);
  if (s.emi > 0 || ytd.emi > 0) ded.push(["Loan EMI", s.emi || 0, ytd.emi]);
  if (s.tds > 0 || ytd.tds > 0) ded.push(["Income Tax (TDS)", s.tds || 0, ytd.tds]);
  for (const x of exOf("d")) ded.push([x.n, x.a, null]);

  const cell = (x0: number, lbl: string, a: number, b: number | null, bold = false) => {
    text(x0 + 4, y - 9.8, lbl, bold, 7.4, cL - 6);
    right(x0 + cL + cA - 4, y - 9.8, amt(a), bold);
    right(x0 + half - 4, y - 9.8, b === null ? "-" : amt(b), bold);
  };
  for (let i = 0; i < Math.max(earn.length, ded.length); i++) {
    rect(y, RH); lines(y, RH);
    if (earn[i]) cell(L, ...earn[i]);
    if (ded[i]) cell(hx, ...ded[i]);
    y -= RH;
  }
  const totDed = (s.pfE || 0) + (s.esiE || 0) + (s.ptax || 0) + (s.lwfE || 0) + (s.adv || 0) + (s.emi || 0) + (s.tds || 0) + (s.exD || 0);
  const ytdDed = (ytd.pfE || 0) + (ytd.esiE || 0) + (ytd.ptax || 0) + (ytd.adv || 0) + (ytd.emi || 0) + (ytd.tds || 0);
  rect(y, RH, true); lines(y, RH);
  cell(L, "Total Earnings", s.gross, ytd.gross, true);
  cell(hx, "Total Deductions", totDed, ytdDed, true);
  y -= RH;

  // ---- net pay ----
  rect(y, RH + 3, true);
  text(L + 4, y - 11, "Net Pay (Take-home) :", true, 8.5);
  text(L + 118, y - 11, "Rs. " + amt(s.net), true, 9.5);
  right(L + W - 5, y - 11, "YTD net: Rs. " + amt(ytd.net), false, 7);
  y -= RH + 3;
  rect(y, RH);
  text(L + 4, y - 9.8, "In Words :", true, 7.4);
  text(L + 50, y - 9.8, rupeesInWords(s.net), true, 7.4, W - 56);
  y -= RH;

  // ---- employer side + payment status ----
  rect(y, RH);
  text(L + 4, y - 9.8,
    `Employer contribution (not deducted from you):  PF ${amt(s.pfR)}  |  ESIC ${amt(s.esiR)}  |  Admin ${amt(s.adm)}${s.edli ? `  |  EDLI ${amt(s.edli)}` : ""}${s.lwfR ? `  |  LWF ${amt(s.lwfR)}` : ""}  |  ${c.ctcGrat || c.ctcBonus || c.ctcIns ? "Cost this month" : "Monthly CTC"} ${amt(s.ctc)}`,
    false, 7, W - 8, grey);
  y -= RH;
  rect(y, RH);
  text(L + 4, y - 9.8,
    `Salary ${s.paid ? "credited on" : "scheduled for"} ${dt(s.payDate) || "-"}   |   PF ${s.pfDone ? "deposited on" : "due on"} ${dt(s.pfDate) || "-"}`,
    true, 7.4, W - 8);
  y -= RH;

  text(L, y - 10, "This is a computer generated payslip and does not require a signature. Confidential: for the named employee only.", false, 6.4, W, grey);

  return pdf.save();
}
