import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { bulkZ } from "@/lib/validate";
import { requireHr, requireMfa } from "@/lib/auth";
import { isLocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { layout, mailOn, sendBatch } from "@/lib/mail";
import { monthName } from "@/lib/fmt";
import { assertSlipsFree, syncSlips } from "@/lib/payables";
import { claimInSalaryMsg, claimLikeEarnings } from "@/lib/separation";

// Apply publish / credited / PF-deposited / dates to ALL payslips of a month
export const POST = handler(async (req: Request) => {
  const u = await requireHr();
  const { m, ...set } = await body(req, bulkZ);
  if (set.paid !== undefined) requireMfa(u); // marking salary credited releases money
  await db();
  const co = await Company.findById(u.cid).select("lockedMonths");
  if (isLocked(co, m) && set.pub !== undefined) throw new HttpError(423, `${m} is locked. Unlock it to change publishing.`);

  // people who are about to see their payslip for the first time
  if (set.pub !== undefined || set.paid !== undefined || set.payDate !== undefined)
    await assertSlipsFree((await Payslip.find({ cid: u.cid, m }).select("_id").lean()).map((s: { _id: unknown }) => s._id));
  if (set.pub === true) { // publishing pays these: refuse if any payslip carries a claim as a salary earning
    const bad = (await Payslip.find({ cid: u.cid, m, pub: { $ne: true } }).select("ex").lean()).flatMap((s: { ex?: { n: string; t: string }[] }) => claimLikeEarnings(s.ex));
    if (bad.length) throw new HttpError(400, claimInSalaryMsg([...new Set(bad)]));
  }
  const fresh = set.pub === true ? await Payslip.find({ cid: u.cid, m, pub: { $ne: true } }).select("uid").lean() : [];
  const r = await Payslip.updateMany({ cid: u.cid, m }, { $set: set });
  await syncSlips(u.cid, { m }, u);
  await audit(u, "bulk", "payroll", m, `${m}: ${Object.entries(set).map(([k, v]) => `${k}=${v}`).join(", ")} (${r.modifiedCount} payslips)`);

  let emailed = 0;
  if (fresh.length && (await mailOn(u.cid, "published"))) {
    const users = await User.find({ _id: { $in: fresh.map((f: { uid: unknown }) => f.uid) } }).select("email name").lean();
    emailed = await sendBatch(u.cid, users.map((e: { email: string; name: string }) => ({
      to: e.email, subject: `Your payslip for ${monthName(m)} is ready`,
      html: layout("Your payslip is ready", `Hello ${e.name}, your payslip for ${monthName(m)} has been published.`, undefined, { label: "View payslip", path: "/me/payslips" }),
    })));
  }
  return ok({ updated: r.modifiedCount, emailed });
});
