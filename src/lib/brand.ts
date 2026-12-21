/**
 * Company branding (Phase 7.5): a logo and an accent colour, used on payslip PDFs, emails and the app's sidebar.
 * Logos are PNG or JPEG only (never SVG: it can carry script), at most 300 KB, and must parse as an image.
 */
import { readFile } from "fs/promises";
import path from "path";
import { PDFDocument } from "pdf-lib";
import { HttpError } from "./api";
import { Company, CompanyLogo } from "./models";

export const LOGO_MAX = 300 * 1024;
export const HEX = /^#[0-9a-f]{6}$/i;
export const DEFAULT_COLOR = "#005F6A"; // peacock teal, the product's own

/** Checks the bytes really are a PNG / JPEG of a sensible size, whatever the file name or browser says. */
export async function checkLogo(b: Buffer): Promise<{ type: "image/png" | "image/jpeg"; w: number; h: number }> {
  if (!b.length) throw new HttpError(400, "Choose an image file");
  if (b.length > LOGO_MAX) throw new HttpError(400, "The logo must be 300 KB or smaller");
  const png = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (!png && !jpg) throw new HttpError(400, "Use a PNG or JPEG image");
  let w = 0, h = 0;
  try {
    const doc = await PDFDocument.create();
    const img = png ? await doc.embedPng(b) : await doc.embedJpg(b);
    ({ width: w, height: h } = img);
  } catch {
    throw new HttpError(400, "That image could not be read. Save it again as PNG or JPEG.");
  }
  if (w < 32 || h < 16 || w > 4000 || h > 4000) throw new HttpError(400, "The logo should be between 32 and 4000 pixels wide");
  return { type: png ? "image/png" : "image/jpeg", w, h };
}

// The install's own (first) company keeps the bundled logo until it uploads one; every other company starts without.
let ownerId: Promise<string> | null = null;
const installOwner = () => (ownerId ??= Company.findOne().sort({ _id: 1 }).select("_id").lean<{ _id: unknown }>().then((c) => String(c?._id ?? "")).catch(() => { ownerId = null; return ""; }));

/** The logo for this company's payslips, or null for none. */
export async function logoBytes(cid: unknown): Promise<Uint8Array | null> {
  const l = await CompanyLogo.findOne({ cid }).select("data").lean<{ data?: { buffer?: ArrayBuffer } | Buffer }>();
  if (l?.data) return toBytes(l.data);
  if ((await installOwner()) !== String(cid)) return null;
  const pub = path.join(process.cwd(), "public");
  return readFile(path.join(pub, "layerix-logo-pdf.png")).catch(() => readFile(path.join(pub, "layerix-logo.png"))).catch(() => null);
}

function toBytes(d: unknown): Uint8Array {
  if (Buffer.isBuffer(d)) return d;
  const x = d as { buffer?: Uint8Array | ArrayBuffer; value?: () => Uint8Array };
  if (typeof x.value === "function") return x.value(); // BSON Binary from .lean()
  return new Uint8Array(x.buffer as ArrayBuffer);
}
export { toBytes as logoData };

/** The accent colour to use, always a safe #rrggbb (it goes into HTML and PDFs). */
export const colorOf = (c?: { brandColor?: string | null } | null) => (c?.brandColor && HEX.test(c.brandColor) ? c.brandColor : DEFAULT_COLOR);

/** #rrggbb -> [r,g,b] in 0..1, mixed with white by `light` (0 = the colour, 1 = white). */
export function rgbOf(hex: string, light = 0): [number, number, number] {
  const n = parseInt((HEX.test(hex) ? hex : DEFAULT_COLOR).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v + (255 - v) * light) / 255) as [number, number, number];
}

/** WCAG contrast of white text on this colour; the settings page warns below 4.5 (buttons would be hard to read). */
export function contrastWithWhite(hex: string) {
  const lum = rgbOf(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
  return 1.05 / (L + 0.05);
}

/** What the sidebar shows: the uploaded logo, else the bundled one for the install's own company, else the name. */
export async function brandFor(cid: unknown): Promise<{ logo: string | null; name: string; bundled: boolean }> {
  const c = await Company.findById(cid).select("name logoAt").lean<{ name?: string; logoAt?: Date }>().catch(() => null);
  const logo = c?.logoAt ? `/api/company/logo?v=${new Date(c.logoAt).getTime()}` : null;
  return { logo, name: c?.name ?? "", bundled: !logo && (await installOwner()) === String(cid) };
}
