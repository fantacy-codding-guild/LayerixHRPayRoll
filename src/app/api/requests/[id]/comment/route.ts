import { z } from "zod";
import { db } from "@/lib/db";
import { Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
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
  if (!mine && u.role !== "hr") throw new HttpError(403, "Not allowed");
  r.cm.push({ by: u._id, bn: u.name, t, hr: !mine });
  r.st = mine ? "open" : "answered";
  await r.save();
  if (!mine) { const emp = await User.findById(r.uid); if (emp) void notifyDecision(r, emp); }
  return ok();
});
