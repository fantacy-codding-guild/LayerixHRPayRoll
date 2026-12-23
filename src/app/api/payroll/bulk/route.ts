import { db } from "@/lib/db";
import { pushTo } from "@/lib/push";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { bulkZ } from "@/lib/validate";
import { requireMfa } from "@/lib/auth";
import { payAccess, payAccessFor } from "@/lib/payscope";
import { assertNotWithFinance, assertPublishAllowed, settleSubs } from "@/lib/finflow";
import { isLocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { layout, mailOn, sendBatch } from "@/lib/mail";
import { monthName } from "@/lib/fmt";
import { assertSlipsFree, syncSlips } from "@/lib/payables";
import { claimInSalaryMsg, claimLikeEarnings } from "@/lib/separation";
import { assertPublishable } from "@/lib/precheck";

// Apply publish / credited / PF-deposited / dates to ALL payslips of a month
export const POST = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const { m, ...set } = await body(req, bulkZ);
  if (set.paid !== undefined) requireMfa(u); // marking salary credited releases money
  const co = await Company.findById(u.cid).select("lockedMonths finFlow");
  // branch HR: only their branch's payslips. Marking salaries paid leaves out your own: someone else marks that one.
  const mine = set.paid === undefined ? a.slips({ m }) : { $and: [a.slips({ m }), { uid: { $ne: u._id } }] };
  const ownLeft = set.paid !== undefined && !!(await Payslip.exists({ cid: u.cid, m, uid: u._id }));
  if (set.pub !== undefined) {
    const pp = await payAccessFor(u, a.actor, "payroll.publish");
    if (!pp.all && (a.all || (a.uids ?? []).some((x) => !pp.has(x)))) throw new HttpError(403, "You can't publish payslips for everyone in this list");
    const cur = await Payslip.find(mine).select("finSt pub").lean();
    assertNotWithFinance(cur);
    if (set.pub) assertPublishAllowed(co, cur.filter((s: { pub?: boolean }) => !s.pub));
  }
  if (isLocked(co, m) && set.pub !== undefined) throw new HttpError(423, `${m} is locked. Unlock it to change publishing.`);

  // people who are about to see their payslip for the first time
  if (set.pub !== undefined || set.paid !== undefined || set.payDate !== undefined)
    await assertSlipsFree((await Payslip.find(mine).select("_id").lean()).map((s: { _id: unknown }) => s._id));
  if (set.pub === true) { // publishing pays these: refuse if any payslip carries a claim as a salary earning
    const bad = (await Payslip.find({ ...mine, pub: { $ne: true } }).select("ex").lean()).flatMap((s: { ex?: { n: string; t: string }[] }) => claimLikeEarnings(s.ex));
    if (bad.length) throw new HttpError(400, claimInSalaryMsg([...new Set(bad)]));
    await assertPublishable(u.cid, m, a.uids); // pre-payroll blockers: negative net pay, impossible days, duplicate Emp IDs
  }
  const fresh = set.pub === true ? await Payslip.find({ ...mine, pub: { $ne: true } }).select("uid").lean() : [];
  const ids = (await Payslip.find(mine).select("_id").lean()).map((s: { _id: unknown }) => s._id);
  const r = await Payslip.updateMany({ _id: { $in: ids } }, { $set: set });
  await syncSlips(u.cid, { ids }, u);
  if (set.paid === true) await settleSubs(u.cid, ids);
  await audit(u, "bulk", "payroll", m, `${m}: ${Object.entries(set).map(([k, v]) => `${k}=${v}`).join(", ")} (${r.modifiedCount} payslips)`);

  let emailed = 0;
  if (fresh.length) void pushTo(fresh.map((f: { uid: unknown }) => f.uid), { title: "Your payslip is ready", body: `Your payslip for ${monthName(m)} has been published.`, link: "/me/payslips" });
  if (fresh.length && (await mailOn(u.cid, "published"))) {
    const users = await User.find({ _id: { $in: fresh.map((f: { uid: unknown }) => f.uid) } }).select("email name").lean();
    emailed = await sendBatch(u.cid, users.map((e: { email: string; name: string }) => ({
      to: e.email, subject: `Your payslip for ${monthName(m)} is ready`,
      html: layout("Your payslip is ready", `Hello ${e.name}, your payslip for ${monthName(m)} has been published.`, undefined, { label: "View payslip", path: "/me/payslips" }),
    })));
  }
  return ok({ updated: r.modifiedCount, emailed, ownLeft });
});
