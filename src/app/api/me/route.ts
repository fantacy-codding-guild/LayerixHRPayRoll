import { db } from "@/lib/db";
import { Company, Payslip, User, SAFE } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";

export const GET = handler(async () => {
  const s = await requireUser();
  await db();
  const u = await User.findById(s._id).select(SAFE);
  const company = await Company.findById(s.cid).select("name");
  const slips = s.role === "emp" ? await Payslip.find({ uid: s._id, pub: true }).sort({ m: -1 }).lean() : [];
  return ok({ user: u, company, slips });
});
