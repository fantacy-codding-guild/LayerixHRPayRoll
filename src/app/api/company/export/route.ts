import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { can, hasCompanyWide } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { exportCompany } from "@/lib/dataexport";

// Phase 7.9: the company's complete data as gzipped JSON (to move elsewhere, or to keep before deleting the account).
// It holds readable PAN and bank numbers, so it needs the full-backup permission company-wide and a two-step session.
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  const actor = await loadActor(u);
  if (!can(actor, "data.export_full") || !hasCompanyWide(actor, "data.export_full")) throw new HttpError(403, "The full export needs the full-backup permission");
  if (!u.mfaOk) throw new HttpError(403, "The full export needs two-step login. Turn it on under Security, then sign in again with your code.");
  await db();
  const co = await Company.findById(u.cid).select("name").lean<{ name: string }>();
  if (!co) throw new HttpError(404, "Company not found");
  await audit(u, "export", "company", u.cid, "Full company data export downloaded (readable PAN and bank numbers)");
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = co.name.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 40) || "company";
  return new Response(await exportCompany(u.cid, { company: co.name, by: u.name, byEmail: u.email }), {
    headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${safe}_export_${stamp}.json.gz"`, "cache-control": "private, no-store" },
  });
});
