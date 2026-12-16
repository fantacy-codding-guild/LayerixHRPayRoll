import { db } from "@/lib/db";
import { Batch, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireFinance } from "@/lib/auth";
import { TYPE_LABEL } from "@/lib/workflow";

// Approved reimbursements and loans waiting for payment, plus recent batches
export const GET = handler(async () => {
  const u = await requireFinance();
  await db();
  const reqs = await Req.find({ cid: u.cid, ty: { $in: ["reimb", "loan"] }, st: "approved" }).sort({ createdAt: 1 }).limit(500).lean();
  const emps = new Map((await User.find({ _id: { $in: reqs.map((r: { uid: unknown }) => r.uid) } }).select("name eid bank ifsc").lean()).map((e: { _id: unknown }) => [String(e._id), e]));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = reqs.map((r: any) => {
    const e: any = emps.get(String(r.uid)) ?? {};
    return { id: String(r._id), ty: r.ty, label: TYPE_LABEL[r.ty], amt: r.d.amt, detail: r.ty === "reimb" ? `${r.d.cat}${r.d.billNo ? `, bill ${r.d.billNo}` : ""}` : `${r.d.kind}, ${r.d.months} month(s)`,
      who: e.name, eid: e.eid, hasBank: !!(e.bank && e.ifsc), batch: r.pay?.batch ? String(r.pay.batch) : null, own: String(r.uid) === String(u._id) };
  });
  const batches = await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(30).lean();
  return ok({ items, batches });
});
