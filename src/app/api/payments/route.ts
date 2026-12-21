import { db } from "@/lib/db";
import { Batch, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireFinance } from "@/lib/auth";
import { TYPE_LABEL } from "@/lib/workflow";
import { PAYABLE_TYPES, payAmount, payDetail } from "@/lib/consts";

// Approved reimbursements and loans waiting for payment, plus recent batches
export const GET = handler(async () => {
  const u = await requireFinance();
  await db();
  const reqs = await Req.find({ cid: u.cid, ty: { $in: PAYABLE_TYPES }, st: "approved" }).sort({ createdAt: 1 }).limit(500).lean();
  const emps = new Map((await User.find({ _id: { $in: reqs.map((r: { uid: unknown }) => r.uid) } }).select("name eid bank ifsc").lean()).map((e: { _id: unknown }) => [String(e._id), e]));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = reqs.map((r: any) => {
    const e: any = emps.get(String(r.uid)) ?? {};
    return { id: String(r._id), ty: r.ty, label: TYPE_LABEL[r.ty], amt: payAmount(r), detail: payDetail(r),
      who: e.name, eid: e.eid, hasBank: !!(e.bank && e.ifsc), batch: r.pay?.batch ? String(r.pay.batch) : null, own: String(r.uid) === String(u._id) };
  });
  const batches = await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(30).lean();
  return ok({ items, batches, me: String(u._id) });
});
