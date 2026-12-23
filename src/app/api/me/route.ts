import { db } from "@/lib/db";
import { Branch, Company, Payslip, User, SAFE } from "@/lib/models";
import { payRules, RULE_FIELDS } from "@/lib/salary";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";

export const GET = handler(async () => {
  const s = await requireUser();
  await db();
  const u = await User.findById(s._id).select(SAFE);
  const co = await Company.findById(s.cid).select(`name components ${RULE_FIELDS}`).lean();
  const br = u?.branchId ? await Branch.findOne({ _id: u.branchId, cid: s.cid }).select("state").lean() : null;
  const slips = s.role === "emp" ? await Payslip.find({ uid: s._id, pub: true }).sort({ m: -1 }).lean() : [];
  return ok({ user: u, company: co ? { _id: co._id, name: co.name } : null, slips,
    ...(s.role === "emp" ? { pay: payRules(co), state: br?.state ?? "", comps: co?.components ?? [] } : {}) }); // for their own salary breakup
});
