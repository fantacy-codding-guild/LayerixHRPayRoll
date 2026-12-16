import { z } from "zod";
import { db } from "@/lib/db";
import { Batch, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireFinance } from "@/lib/auth";
import { addMonths, isDate, todayIST } from "@/lib/dates";
import { layout, sendBatch } from "@/lib/mail";
import { audit } from "@/lib/audit";

// Finance records the bank reference. Loans start their EMI deductions from the month after payment.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireFinance();
  const { id } = await params;
  const d = await body(req, z.object({ ref: z.string().trim().min(3).max(60), on: z.string().default("") }));
  const on = isDate(d.on) ? d.on : todayIST();
  await db();
  const b = await Batch.findOne({ _id: id, cid: u.cid });
  if (!b) throw new HttpError(404, "Batch not found");
  if (b.st === "paid") throw new HttpError(400, "This batch is already marked as paid");
  const reqs = await Req.find({ _id: { $in: b.items }, st: "approved" });
  if (reqs.some((r) => String(r.uid) === String(u._id))) throw new HttpError(403, "You can't mark a batch paid when it contains your own claim");
  for (const r of reqs) {
    r.st = "paid";
    r.pay = { ref: d.ref, on, batch: b._id };
    if (r.ty === "loan") { r.d.start = addMonths(on.slice(0, 7), 1); r.markModified("d"); }
    await r.save();
  }
  b.st = "paid"; b.ref = d.ref; b.on = on;
  await b.save();
  const emps = await User.find({ _id: { $in: reqs.map((r) => r.uid) } }).select("email name").lean();
  const byId = new Map(emps.map((e: { _id: unknown; email: string; name: string }) => [String(e._id), e]));
  await sendBatch(u.cid, reqs.flatMap((r) => { const e = byId.get(String(r.uid)); return e ? [{ to: e.email, subject: "Your payment has been made", html: layout("Payment made", `Hello ${e.name}, Rs ${r.d.amt} for your ${r.ty === "loan" ? "loan or advance" : "reimbursement"} was paid on ${on}.`, [["Reference", d.ref]]) }] : []; }));
  await audit(u, "paid", "payment", b._id, `Batch #${b.no} paid, ref ${d.ref}`);
  return ok();
});
