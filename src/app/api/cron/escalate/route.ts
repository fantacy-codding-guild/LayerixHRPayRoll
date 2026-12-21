import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { layout, mailOn, sendMail } from "@/lib/mail";
import { summary, TYPE_LABEL } from "@/lib/workflow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Overdue approvals. Call daily from Vercel Cron or any pinger with  Authorization: Bearer <CRON_SECRET>.
// For each pending step older than the company's escalateDays: flag it (once), remind the approver, and tell HR,
// who may now decide it themselves (canActOn allows HR on overdue steps).
function authorise(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(503, "CRON_SECRET is not set");
  const got = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(secret);
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "Unauthorised");
}

async function run(req: Request) {
  authorise(req);
  await db();
  let flagged = 0;
  for (const co of await Company.find({}).select("mail").lean() as A[]) {
    const days = co.mail?.escalateDays ?? 3;
    const cutoff = new Date(Date.now() - days * 86400e3);
    const reqs = await Req.find({ cid: co._id, st: "pending", createdAt: { $lte: cutoff } }).limit(1000);
    const hr = (await User.find({ cid: co._id, role: "hr", active: true }).select("email").lean()).map((u: A) => u.email);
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
      const emp: A = await User.findById(r.uid).select("name").lean();
      const approver: A = step.uid ? await User.findById(step.uid).select("email").lean() : null;
      const to = [...new Set([...hr, ...(approver?.email ? [approver.email] : [])])];
      await sendMail(to, `Overdue: ${TYPE_LABEL[r.ty]} request from ${emp?.name ?? "an employee"}`,
        layout("Approval overdue", `This request has waited more than ${days} day(s) for ${step.un ?? "a decision"}. HR can now decide it directly.`, summary(r), { label: "Review request", path: "/approvals" }), { cid: co._id });
    }
  }
  return ok({ flagged });
}

export const GET = handler(run);
export const POST = handler(run);
