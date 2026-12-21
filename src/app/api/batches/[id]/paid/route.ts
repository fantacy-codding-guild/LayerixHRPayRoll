import { z } from "zod";
import mongoose from "mongoose";
import { db } from "@/lib/db";
import { payAmount } from "@/lib/consts";
import { Batch, Payable, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireFinance, requireMfa, requireUser } from "@/lib/auth";
import { addMonths, isDate, todayIST } from "@/lib/dates";
import { layout, sendBatch } from "@/lib/mail";
import { audit } from "@/lib/audit";
import { oidZ } from "@/lib/validate";
import { payableForReq, settleBatch } from "@/lib/payables";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const settleZ = z.object({
  ref: z.string().trim().min(3, "Enter the bank reference").max(60), on: z.string().default(""),
  reason: z.string().trim().max(300).default(""),
  failed: z.array(z.object({ id: oidZ, reason: z.string().trim().min(3, "Give a reason for each failed line").max(200) })).max(300).default([]),
});

// Record the bank's result. Ledger batches: released -> paid (failed lines go back to the queue with their reason).
// Until bank result files are supported this is entered by hand, so it needs a reason. Loans start EMIs the month after payment.
// Maker-checker: the person who made the batch can't record it, and it needs a two-step-login session.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, settleZ);
  const on = isDate(d.on) ? d.on : todayIST();
  await db();
  const pre: A = mongoose.isValidObjectId(id) ? await Batch.findOne({ _id: id, cid: u.cid }).select("by st ledger").lean() : null;
  if (!pre) throw new HttpError(404, "Batch not found");
  if (pre.ledger) {
    if (d.reason.length < 5) throw new HttpError(400, "Say how you confirmed the payment (for example: checked the bank statement)");
    return ok(await settleBatch(u, id, { ref: d.ref, on, reason: d.reason, failed: d.failed }));
  }
  // a batch made before the ledger: the old finance-only flow
  await requireFinance();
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

  for (const r of await Req.find({ _id: { $in: reqs.map((x) => x._id) } }).lean()) await payableForReq(r, u); // keep the ledger in step
  await Payable.updateMany({ sourceId: { $in: reqs.map((x) => x._id) }, status: { $ne: "paid" } }, { $set: { status: "paid", utr: d.ref, paidOn: on, batchId: b._id }, $push: { hist: { st: "paid", by: u._id, bn: u.name, at: new Date(), note: `Batch #${b.no} (made before the ledger), ref ${d.ref}` } } });
  const emps = await User.find({ _id: { $in: reqs.map((r) => r.uid) } }).select("email name").lean();
  const byId = new Map(emps.map((e: { _id: unknown; email: string; name: string }) => [String(e._id), e]));
  await sendBatch(u.cid, reqs.flatMap((r) => { const e = byId.get(String(r.uid)); return e ? [{ to: e.email, subject: "Your payment has been made", html: layout("Payment made", `Hello ${e.name}, Rs ${payAmount(r)} for your ${r.ty === "loan" ? "loan or advance" : r.ty === "exp" ? "expense claim" : "reimbursement"} was paid on ${on}.`, [["Reference", d.ref]]) }] : []; }));
  await audit(u, "paid", "payment", b._id, `Batch #${b.no} paid, ref ${d.ref} (batch made by ${b.bn})`);
  return ok();
});
