import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { authoriseCron } from "@/lib/cronauth";
import { layout, mailOn, sendMail } from "@/lib/mail";
import { roleHolders, targetOf } from "@/lib/org";
import { holdsRole } from "@/lib/permissions";
import { summary, TYPE_LABEL } from "@/lib/workflow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Overdue approvals. Call daily from Vercel Cron or any pinger with  Authorization: Bearer <CRON_SECRET>.
// For each pending step older than the company's escalateDays: flag it (once), remind the approver, and tell HR,
// who may now decide it themselves (canActOn allows HR on overdue steps).
async function run(req: Request) {
  authoriseCron(req);
  await db();
  let flagged = 0;
  for (const co of await Company.find({}).select("mail").lean() as A[]) {
    const days = co.mail?.escalateDays ?? 3;
    const cutoff = new Date(Date.now() - days * 86400e3);
    const reqs = await Req.find({ cid: co._id, st: "pending", createdAt: { $lte: cutoff } }).limit(1000);
    const hr = reqs.length ? await roleHolders(co._id, "hr_admin") : [];
    const mail = await mailOn(co._id, "approvals");
    for (const r of reqs) {
      const i = r.steps.findIndex((s: A) => s.st === "pending");
      const step = r.steps[i];
      if (i < 0 || step.esc || new Date(step.since ?? r.createdAt) > cutoff) continue;
      // atomic: only the run that flips esc sends the emails
      const won = await Req.updateOne({ _id: r._id, st: "pending", [`steps.${i}.st`]: "pending", [`steps.${i}.esc`]: { $ne: true } }, { $set: { [`steps.${i}.esc`]: true } });
      if (!won.modifiedCount) continue;
      flagged++;
      if (!mail) continue;
      const emp: A = await User.findById(r.uid).select("name mgr branchId deptId teamId branch dept").lean();
      const approver: A = step.uid ? await User.findById(step.uid).select("email").lean() : null;
      const to = [...new Set([...hr.filter((h) => holdsRole(h.actor, "hr_admin", targetOf(emp))).map((h) => h.email), ...(approver?.email ? [approver.email] : [])])];
      await sendMail(to, `Overdue: ${TYPE_LABEL[r.ty]} request from ${emp?.name ?? "an employee"}`,
        layout("Approval overdue", `This request has waited more than ${days} day(s) for ${step.un ?? "a decision"}. HR can now decide it directly.`, summary(r), { label: "Review request", path: "/approvals" }), { cid: co._id });
    }
  }
  return ok({ flagged });
}

export const GET = handler(run);
export const POST = handler(run);
