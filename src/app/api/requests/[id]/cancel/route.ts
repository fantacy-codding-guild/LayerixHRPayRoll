import { db } from "@/lib/db";
import { Company, Req } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { assertUnlocked } from "@/lib/workflow";
import { monthOf, todayIST } from "@/lib/dates";
import { audit } from "@/lib/audit";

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
  r.st = r.ty === "help" ? "closed" : "cancelled";
  await r.save();
  await audit(u, "cancel", r.ty, r._id, `${u.name} cancelled a ${r.ty} request`);
  return ok();
});
