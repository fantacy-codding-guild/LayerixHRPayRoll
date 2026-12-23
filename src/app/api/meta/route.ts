import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { widest } from "@/lib/permissions";
import { payRules, RULE_FIELDS } from "@/lib/salary";
import { leaveTypesOf, weeklyOffOf } from "@/lib/workflow";

// Company lists every signed-in user needs: branches, departments, holidays, leave types, policy
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const co = await Company.findById(u.cid).select(`name branches departments holidays leaveTypes weeklyOff policy components lockedMonths ${RULE_FIELDS}`);
  const holidays = (co?.holidays ?? []).filter((h: { br?: string }) => !u.acc.emp || !h.br || h.br === u.branch).map((h: { d: string; n: string; br?: string }) => ({ d: h.d, n: h.n, br: h.br || "" })).sort((a: { d: string }, b: { d: string }) => a.d.localeCompare(b.d));
  const isMgr = (widest(await loadActor(u), "attendance.view") ?? "self") !== "self";
  return ok({
    company: co?.name, branches: co?.branches ?? [], departments: co?.departments ?? [], holidays,
    leaveTypes: leaveTypesOf(co), weeklyOff: weeklyOffOf(co), policy: co?.policy, lockedMonths: co?.lockedMonths ?? [],
    components: u.acc.hr ? co?.components ?? [] : [],
    pay: u.acc.hr ? payRules(co) : undefined, // how a gross is split and what is deducted
    me: { role: u.role, acc: u.acc, name: u.name, fin: !!u.fin, isMgr, seeSal: !!u.seeSal },
  });
});
