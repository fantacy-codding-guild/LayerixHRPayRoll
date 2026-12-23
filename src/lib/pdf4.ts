import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Row } from "./salary";
import { rupeesInWords } from "./words";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const clean = (v: unknown) => String(v ?? "").replace(/[^\x20-\x7E]/g, "?");
const amt = (n: number) => Math.round(n).toLocaleString("en-IN");
const dt = (s?: string) => (s ? new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "-");

/** Salary breakup (A4): what someone earns, what is deducted, their take-home and their cost to the company, monthly and annual. */
export async function breakupPdf(co: A, e: A, rows: Row[], net: number, note: string, date: string, logo?: Uint8Array | null) {
  const pdf = await PDFDocument.create();
  const pg = pdf.addPage([595.28, 841.89]);
  const F = await pdf.embedFont(StandardFonts.Helvetica), B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = 48, R = 547, C1 = 430, H = 20;
  const hex = /^#[0-9a-f]{6}$/i.test(String(co?.brandColor ?? "")) ? String(co.brandColor) : "#014098";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const brand = rgb(r, g, b), shade = rgb(r * 0.1 + 0.9, g * 0.1 + 0.9, b * 0.1 + 0.9), grey = rgb(0.38, 0.38, 0.38), line = rgb(0.75, 0.75, 0.75);
  let y = 790;
  const t = (x: number, v: unknown, o: { b?: boolean; s?: number; r?: boolean; w?: number; c?: ReturnType<typeof rgb> } = {}) => {
    const f = o.b ? B : F, s = o.s ?? 10;
    let x1 = clean(v);
    while (o.w && x1.length > 3 && f.widthOfTextAtSize(x1, s) > o.w) x1 = x1.slice(0, -3) + "..";
    pg.drawText(x1, { x: o.r ? x - f.widthOfTextAtSize(x1, s) : x, y, size: s, font: f, color: o.c ?? rgb(0, 0, 0) });
  };
  if (logo) {
    const img = await pdf.embedPng(logo).catch(() => pdf.embedJpg(logo)).catch(() => null);
    if (img) { const w = Math.min(130, (40 * img.width) / img.height); pg.drawImage(img, { x: R - w, y: 776, width: w, height: (w * img.height) / img.width }); }
  }
  t(L, String(co?.name ?? "").toUpperCase(), { b: true, s: 12, w: 350 }); y -= 14;
  t(L, [co?.address, co?.state, co?.pincode].filter(Boolean).join(", "), { s: 8.5, c: grey, w: 350 }); y -= 34;
  t(L, "Salary breakup", { b: true, s: 15, c: brand }); t(R, `As on ${dt(date)}`, { s: 9, c: grey, r: true }); y -= 24;
  for (const [k, v] of [["Name", `${e.name}${e.eid ? ` (${e.eid})` : ""}`], ["Designation", e.desig || "-"], ["Department", e.dept || "-"], ["Date of joining", dt(e.doj)]]) {
    t(L, k, { s: 9.5, c: grey }); t(L + 100, v, { w: 390 }); y -= 15;
  }
  y -= 14;
  const band = (h: number, fill: ReturnType<typeof rgb>) => pg.drawRectangle({ x: L - 6, y: y - 6, width: R - L + 12, height: h, color: fill });
  band(H, brand);
  const white = rgb(1, 1, 1);
  t(L, "Component", { b: true, c: white }); t(C1, "Monthly (Rs)", { b: true, r: true, c: white }); t(R, "Annual (Rs)", { b: true, r: true, c: white }); y -= H;
  for (const x of rows) {
    if (x.kind === "head") { y -= 4; t(L, x.n, { b: true, s: 9, c: brand }); y -= H - 3; continue; }
    if (x.kind === "total") band(H, shade);
    t(L, x.n, { b: x.kind === "total" }); t(C1, amt(x.m), { b: x.kind === "total", r: true }); t(R, amt(x.y), { b: x.kind === "total", r: true });
    pg.drawLine({ start: { x: L - 6, y: y - 6 }, end: { x: R + 6, y: y - 6 }, thickness: 0.4, color: line });
    y -= H;
  }
  y -= 6; t(L, `Take-home a month: Rs ${amt(net)} (${rupeesInWords(net)})`, { b: true, s: 9.5, w: 500 }); y -= 20;
  for (const s of note.split("\n")) { t(L, s, { s: 8, c: grey, w: 500 }); y -= 11; }
  return pdf.save();
}
