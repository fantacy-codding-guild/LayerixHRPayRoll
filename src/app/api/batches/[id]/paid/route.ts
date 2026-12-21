import { z } from "zod";
import mongoose from "mongoose";
import { db } from "@/lib/db";
import { payAmount } from "@/lib/consts";
import { Batch, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireFinance, requireMfa } from "@/lib/auth";
import { addMonths, isDate, todayIST } from "@/lib/dates";
import { layout, sendBatch } from "@/lib/mail";
import { audit } from "@/lib/audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Finance records the bank reference. Loans start their EMI deductions from the month after payment.
// Maker-checker: the person who made the batch can't mark it paid, and marking paid needs a two-step-login session.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireFinance();
  const { id } = await params;
  const d = await body(req, z.object({ ref: z.string().trim().min(3).max(60), on: z.string().default("") }));
  const on = isDate(d.on) ? d.on : todayIST();
  await db();
  const pre: A = await Batch.findOne({ _id: id, cid: u.cid }).select("by st").lean();
  if (!pre) throw new HttpError(404, "Batch not found");
  if (pre.st === "paid") throw new HttpError(400, "This batch is already marked as paid");
  if (String(pre.by) === String(u._id)) throw new HttpError(403, "You made this batch, so someone else must mark it paid (maker-checker).");
  requireMfa(u);

  let b: A, reqs: A[] = [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // claim the batch first: a double click or two people at once mark it paid exactly once
      b = await Batch.findOneAndUpdate({ _id: id, cid: u.cid, st: { $ne: "paid" } }, { $set: { st: "paid", ref: d.ref, on, pby: u._id, pbn: u.name, pat: new Date() } }, { new: true, session });
      if (!b) throw new HttpError(400, "This batch is already marked as paid");
      reqs = await Req.find({ _id: { $in: b.items }, cid: u.cid, st: "approved" }).session(session).lean();
      if (reqs.some((r) => String(r.uid) === String(u._id))) throw new HttpError(403, "You can't mark a batch paid when it contains your own claim");
      for (const r of reqs) {
        const set: A = { st: "paid", pay: { ref: d.ref, on, batch: b._id } };
        if (r.ty === "loan") set["d.start"] = addMonths(on.slice(0, 7), 1);
        await Req.updateOne({ _id: r._id, st: "approved" }, { $set: set, $inc: { __v: 1 } }, { session });
      }
    });
  } finally {
    await session.endSession();
  }

  const emps = await User.find({ _id: { $in: reqs.map((r) => r.uid) } }).select("email name").lean();
  const byId = new Map(emps.map((e: { _id: unknown; email: string; name: string }) => [String(e._id), e]));
  await sendBatch(u.cid, reqs.flatMap((r) => { const e = byId.get(String(r.uid)); return e ? [{ to: e.email, subject: "Your payment has been made", html: layout("Payment made", `Hello ${e.name}, Rs ${payAmount(r)} for your ${r.ty === "loan" ? "loan or advance" : r.ty === "exp" ? "expense claim" : "reimbursement"} was paid on ${on}.`, [["Reference", d.ref]]) }] : []; }));
  await audit(u, "paid", "payment", b._id, `Batch #${b.no} paid, ref ${d.ref} (batch made by ${b.bn})`);
  return ok();
});
