import { db } from "@/lib/db";
import { Company, Req } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { assertUnlocked } from "@/lib/workflow";
import { monthOf, todayIST } from "@/lib/dates";
import { audit } from "@/lib/audit";
import { releaseLines } from "@/lib/expenseservice";

// Withdraw your own request while it is pending (an approved leave can be cancelled until it starts)
export const POST = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("emp");
  const { id } = await params;
  await db();
  const r = await Req.findOne({ _id: id, uid: u._id });
  if (!r) throw new HttpError(404, "Request not found");
  const okLeave = r.ty === "leave" && r.st === "approved" && r.d.from > todayIST();
  if (r.st !== "pending" && !okLeave && !(r.ty === "help" && r.st !== "closed")) throw new HttpError(400, "This request can't be cancelled any more");
  if (r.ty === "leave") assertUnlocked(await Company.findById(u.cid), monthOf(r.d.from));
  // atomic: only cancels if nobody decided it in the meantime
  const done = await Req.updateOne({ _id: r._id, st: r.st }, { $set: { st: r.ty === "help" ? "closed" : "cancelled" } });
  if (!done.modifiedCount) throw new HttpError(409, "This request changed meanwhile. Refresh and try again.");
  if (r.ty === "exp") await releaseLines(r._id); // the lines go back to drafts so they can be fixed and resubmitted
  await audit(u, "cancel", r.ty === "att" ? "attendance" : r.ty, r._id, `${u.name} cancelled ${r.ty === "att" ? "an attendance" : `a ${r.ty}`} request`);
  return ok();
});
