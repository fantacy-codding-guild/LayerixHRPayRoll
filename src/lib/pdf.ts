import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;

const clean = (v: unknown) => String(v ?? "").replace(/[^\x20-\x7E]/g, "?"); // Helvetica: no Rs symbol / Indic script
const amt = (n: number) => (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (s?: string) =>
  s ? new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "-";
const mon = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

// Layout follows Layerix Salary_slip.docx
export async function slipPdf(s: R, e: R, c: R) {
  const pdf = await PDFDocument.create();
  const pg = pdf.addPage([595, 842]);
  const F = await pdf.embedFont(StandardFonts.Helvetica);
  const B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = 40, W = 515, H = 19, M = L + W / 2, COL = L + W - 140;
  let y = 800;

  const T = (x: number, yy: number, v: unknown, bold = false, size = 9) =>
    pg.drawText(clean(v), { x, y: yy, font: bold ? B : F, size });
  const TR = (xr: number, yy: number, v: unknown, bold = false, size = 9) => {
    const t = clean(v), f = bold ? B : F;
    pg.drawText(t, { x: xr - f.widthOfTextAtSize(t, size), y: yy, font: f, size });
  };
  const TC = (yy: number, v: unknown, size: number, bold = false) => {
    const t = clean(v), f = bold ? B : F;
    pg.drawText(t, { x: (595 - f.widthOfTextAtSize(t, size)) / 2, y: yy, font: f, size });
  };
  const box = (top: number, fill = false) =>
    pg.drawRectangle({
      x: L, y: top - H, width: W, height: H,
      borderColor: rgb(0, 0, 0), borderWidth: 0.7,
      ...(fill ? { color: rgb(0.9, 0.92, 0.96) } : {}),
    });
  const vline = (x: number, top: number) =>
    pg.drawLine({ start: { x, y: top }, end: { x, y: top - H }, thickness: 0.7 });

  TC(y, String(c.name || "").toUpperCase(), 13, true); y -= 15;
  if (c.cin) { TC(y, "CIN: " + c.cin, 9, true); y -= 13; }
  const addr = [c.address, c.state, c.pincode].filter(Boolean).join(", ");
  if (addr) { TC(y, addr, 8.5); y -= 13; }
  const tax = [c.gstin && "GSTIN: " + c.gstin, c.pan && "PAN: " + c.pan, c.pfRegNo && "PF Code: " + c.pfRegNo]
    .filter(Boolean).join("   |   ");
  if (tax) { TC(y, tax, 8); y -= 13; }
  y -= 8;

  const sec = (a: string, b?: string) => {
    box(y, true); T(L + 6, y - 13, a, true, 10);
    if (b) { vline(M, y); T(M + 6, y - 13, b, true, 10); }
    y -= H;
  };
  const pair = (a: [string, unknown], b?: [string, unknown]) => {
    box(y);
    T(L + 6, y - 13, a[0]); T(L + 105, y - 13, a[1], true);
    if (b) { vline(M, y); T(M + 6, y - 13, b[0]); T(M + 105, y - 13, b[1], true); }
    y -= H;
  };

  sec("Employee Information");
  pair(["UAN Number", e.uan]);
  pair(["EMP ID", e.eid], ["Designation", e.desig]);
  pair(["EMP Name", e.name], ["DOJ", dt(e.doj)]);
  pair(["EMP PAN", e.pan], ["Emp Aadhaar", e.aadhaar4 ? "XXXX XXXX " + e.aadhaar4 : ""]);
  sec("Employee Attendance", "Salary Transferred To:");
  pair(["Working Days", s.wd], ["Bank Name", e.bank]);
  pair(["Loss Of Pay Leave", s.lop], ["Account No", e.acc]);
  pair(["Casual Leave", s.cl], ["IFSC Code", e.ifsc]);
  pair(["Medical Leave", s.ml]);
  pair(["Payable Days", s.pd]);
  y -= 8;

  sec("Salary Calculations of " + mon(s.m));
  const row = (label: string, v: number | null, bold = false) => {
    box(y, bold); vline(COL, y);
    T(L + 6, y - 13, label, bold, 9.5);
    TR(L + W - 8, y - 13, v === null ? "Amount (INR)" : amt(v), bold, 9.5);
    y -= H;
  };
  row("Salary Details", null, true);
  row("Basic", s.basic);
  row("House Rent Allowance", s.hra);
  row("Travel Allowance", s.ta);
  row("Special Allowance", s.sp);
  row("Gross Salary", s.gross, true);
  row("Employee Contribution (PF)", s.pfE);
  if (s.esiE > 0) row("Employee State Insurance (ESIC)", s.esiE);
  if (s.ptax > 0) row("Professional Tax", s.ptax);
  row("Advance Amount", s.adv || 0);
  row("Net Salary", s.net, true);
  row("Employer Contribution (PF)", s.pfR);
  if (s.esiR > 0) row("Employer Contribution (ESIC)", s.esiR);
  row("Admin Charges", s.adm);
  row("CTC", s.ctc, true);

  y -= 18;
  T(L, y, `Salary ${s.paid ? "credited on" : "scheduled for"}: ${dt(s.payDate)}`);
  y -= 13;
  T(L, y, `PF ${s.pfDone ? "deposited on" : "due on"}: ${dt(s.pfDate)}`);
  y -= 45;
  T(L, y, "Employee Sign:", true); T(L + 300, y, "Date:", true);
  y -= 30;
  pg.drawText("This is a computer generated payslip.", { x: L, y, font: F, size: 7.5, color: rgb(0.45, 0.45, 0.45) });

  return pdf.save();
}
