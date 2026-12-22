import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { exportCompany, requireBackupAccess } from "@/lib/dataexport";

// Phase 7.9: the company's complete data as gzipped JSON (to move elsewhere, or to keep before deleting the account).
// It holds readable PAN and bank numbers, so it needs the full-backup permission company-wide and a two-step session.
// ?files=1 also includes documents and receipts kept in Layerix storage (a bigger file).
export const maxDuration = 300;
export const GET = handler(async (req: Request) => {
  const files = new URL(req.url).searchParams.get("files") === "1";
  const u = await requireBackupAccess();
  await db();
  const co = await Company.findById(u.cid).select("name").lean<{ name: string }>();
  if (!co) throw new HttpError(404, "Company not found");
  await audit(u, "export", "company", u.cid, `Full company backup downloaded${files ? " with documents and receipts" : ""} (readable PAN and bank numbers)`);
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = co.name.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 40) || "company";
  return new Response(await exportCompany(u.cid, { company: co.name, by: u.name, byEmail: u.email }, { files }), {
    headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${safe}_backup_${stamp}${files ? "_with_files" : ""}.json.gz"`, "cache-control": "private, no-store" },
  });
});
