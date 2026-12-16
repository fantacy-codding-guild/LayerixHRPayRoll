import { z } from "zod";
import { db } from "@/lib/db";
import { Batch, Company, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireFinance } from "@/lib/auth";
import { layout, sendMail } from "@/lib/mail";
import { tableBuffer } from "@/lib/table";
import { TYPE_LABEL } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { todayIST } from "@/lib/dates";

// Turn approved items into a payment batch and email it (with an Excel sheet) to the finance team
export const POST = handler(async (req: Request) => {
  const u = await requireFinance();
  const { ids } = await body(req, z.object({ ids: z.array(z.string()).min(1).max(300) }));
  await db();
  const reqs = await Req.find({ _id: { $in: ids }, cid: u.cid, ty: { $in: ["reimb", "loan"] }, st: "approved", "pay.batch": { $exists: false } });
  if (reqs.length !== ids.length) throw new HttpError(400, "Some items are not approved, or are already in a batch");
  const emps = new Map((await User.find({ _id: { $in: reqs.map((r) => r.uid) } })).map((e) => [String(e._id), e]));
  const total = reqs.reduce((a, r) => a + (r.d.amt || 0), 0);
  const last = await Batch.findOne({ cid: u.cid }).sort({ no: -1 }).select("no").lean();
  const b = await Batch.create({ cid: u.cid, no: (last?.no ?? 0) + 1, items: reqs.map((r) => r._id), total, by: u._id, bn: u.name });
  for (const r of reqs) { r.pay = { batch: b._id }; await r.save(); }

  const rows = reqs.map((r) => { const e = emps.get(String(r.uid)); return [e?.name, e?.eid, TYPE_LABEL[r.ty], r.ty === "reimb" ? `${r.d.cat} ${r.d.billNo || ""}`.trim() : `${r.d.kind} for ${r.d.months} month(s)`, r.d.amt, e?.bank, e?.acc, e?.ifsc]; });
  const file = await tableBuffer(["Name", "Emp ID", "Type", "Details", "Amount", "Bank", "Account number", "IFSC"], rows);
  const co = await Company.findById(u.cid).select("mail name");
  const fin = (await User.find({ cid: u.cid, fin: true, active: true, exited: { $ne: true } }).select("email").lean()).map((x: { email: string }) => x.email);
  const to = [...new Set([...(co?.mail?.financeEmail || "").split(",").map((s: string) => s.trim()).filter(Boolean), ...fin])];
  let emailed = false;
  if (to.length) {
    emailed = await sendMail(to, `Payment batch #${b.no}: ${reqs.length} item(s), Rs ${total}`,
      layout(`Payment batch #${b.no}`, `${u.name} approved ${reqs.length} item(s) for payment. The attached sheet contains bank details: keep it confidential, and mark the batch as paid in the portal once the transfer is done.`,
        [["Items", String(reqs.length)], ["Total", `Rs ${total}`], ["Date", todayIST()]], { label: "Open payments", path: "/payments" }),
      { cid: u.cid, cc: co?.mail?.cc, attachments: [{ filename: `payment-batch-${b.no}.xlsx`, content: file }] });
  }
  await audit(u, "batch", "payment", b._id, `Batch #${b.no}: ${reqs.length} items, Rs ${total}${to.length ? "" : " (no finance email set)"}`);
  return ok({ no: b.no, emailed, recipients: to.length });
});

export const GET = handler(async () => {
  const u = await requireFinance();
  await db();
  return ok({ items: await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(50).lean() });
});
