import { db } from "../../../lib/db";
import { Company, Payslip } from "../../../lib/models";
import { handler, ok } from "../../../lib/api";
import { requireUser } from "../../../lib/auth";

export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const company = await Company.findById(u.cid).select("name");
  const slips =
    u.role === "emp"
      ? await Payslip.find({ uid: u._id, pub: true }).sort({ m: -1 }).lean()
      : [];
  return ok({ user: u, company, slips });
});
