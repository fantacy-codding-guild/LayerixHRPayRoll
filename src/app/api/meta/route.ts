import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { leaveTypesOf, weeklyOffOf } from "@/lib/workflow";

// Company lists every signed-in user needs: branches, departments, holidays, leave types, policy
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const co = await Company.findById(u.cid).select("name branches departments holidays leaveTypes weeklyOff policy components lockedMonths");
  const holidays = (co?.holidays ?? []).filter((h: { br?: string }) => u.role !== "emp" || !h.br || h.br === u.branch).map((h: { d: string; n: string; br?: string }) => ({ d: h.d, n: h.n, br: h.br || "" })).sort((a: { d: string }, b: { d: string }) => a.d.localeCompare(b.d));
  const isMgr = u.role === "emp" && (!!u.mscope || !!(await User.exists({ cid: u.cid, mgr: u._id, exited: { $ne: true } })));
  return ok({
    company: co?.name, branches: co?.branches ?? [], departments: co?.departments ?? [], holidays,
    leaveTypes: leaveTypesOf(co), weeklyOff: weeklyOffOf(co), policy: co?.policy, lockedMonths: co?.lockedMonths ?? [],
    components: u.role === "hr" ? co?.components ?? [] : [],
    me: { role: u.role, name: u.name, fin: !!u.fin, isMgr, seeSal: !!u.seeSal },
  });
});
