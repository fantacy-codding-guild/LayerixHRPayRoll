import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { companyZ } from "@/lib/validate";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  return ok(await Company.findById(u.cid));
});

export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, companyZ);
  if (d.bandHigh <= d.bandLow) throw new HttpError(400, "High band limit must be above the Low band limit");
  await db();
  const c = await Company.findByIdAndUpdate(u.cid, d, { new: true });
  if (!c) throw new HttpError(404, "Company not found");
  await audit(u, "update", "company", c._id, "Company details or payroll rules changed");
  return ok(c);
});
