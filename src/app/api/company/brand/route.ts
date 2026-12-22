import { z } from "zod";
import { db } from "@/lib/db";
import { Company, CompanyLogo } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireHrAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkLogo, colorOf, contrastWithWhite, HEX } from "@/lib/brand";

// Branding (Phase 7.5): the logo and accent colour on payslips, emails and the sidebar.
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const c = await Company.findById(u.cid).select("name brandColor logoAt").lean<{ name: string; brandColor?: string; logoAt?: Date }>();
  if (!c) throw new HttpError(404, "Company not found");
  return ok({ name: c.name, color: colorOf(c), custom: !!c.brandColor, logo: c.logoAt ? `/api/company/logo?v=${new Date(c.logoAt).getTime()}` : null });
});

// accent colour; null goes back to the default
export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { color } = await body(req, z.object({ color: z.string().regex(HEX, "Pick a colour like #014098").nullable() }));
  if (color && contrastWithWhite(color) < 3) throw new HttpError(400, "That colour is too light: white text on it would be hard to read. Pick a darker shade.");
  await db();
  await Company.updateOne({ _id: u.cid }, color ? { $set: { brandColor: color.toUpperCase() } } : { $unset: { brandColor: 1 } });
  await audit(u, "update", "company", u.cid, color ? `Brand colour set to ${color.toUpperCase()}` : "Brand colour reset to the default");
  return ok({ color: colorOf({ brandColor: color }) });
});

// upload or replace the logo (multipart, field "file")
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  if (Number(req.headers.get("content-length") || 0) > 400 * 1024) throw new HttpError(400, "The logo must be 300 KB or smaller");
  const f = (await req.formData().catch(() => null))?.get("file");
  if (!f || typeof f === "string") throw new HttpError(400, "Choose an image file");
  const data = Buffer.from(await f.arrayBuffer());
  const meta = await checkLogo(data);
  await db();
  const at = new Date();
  await CompanyLogo.updateOne({ cid: u.cid }, { $set: { ...meta, data, by: u._id, at } }, { upsert: true });
  await Company.updateOne({ _id: u.cid }, { $set: { logoAt: at } });
  await audit(u, "update", "company", u.cid, `Logo uploaded (${meta.w}x${meta.h}, ${Math.ceil(data.length / 1024)} KB)`);
  return ok({ logo: `/api/company/logo?v=${at.getTime()}` });
});

export const DELETE = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  await CompanyLogo.deleteOne({ cid: u.cid });
  await Company.updateOne({ _id: u.cid }, { $unset: { logoAt: 1 } });
  await audit(u, "delete", "company", u.cid, "Logo removed");
  return ok({ logo: null });
});
