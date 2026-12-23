import { z } from "zod";
import { db } from "@/lib/db";
import { Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor, targetOf } from "@/lib/org";
import { holdsRole } from "@/lib/permissions";
import { notifyDecision } from "@/lib/workflow";

// Help desk conversation: the employee and HR reply to each other
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const { t } = await body(req, z.object({ t: z.string().trim().min(1).max(1500) }));
  await db();
  const r = await Req.findOne({ _id: id, cid: u.cid, ty: "help" });
  if (!r) throw new HttpError(404, "Not found");
  const mine = String(r.uid) === String(u._id);
  const emp = mine ? null : await User.findById(r.uid);
  if (!mine && !(emp && holdsRole(await loadActor(u), "hr_admin", targetOf(emp)))) throw new HttpError(403, "Not allowed"); // HR for this person
  r.cm.push({ by: u._id, bn: u.name, t, hr: !mine });
  r.st = mine ? "open" : "answered";
  await r.save();
  if (emp) void notifyDecision(r, emp);
  return ok();
});
