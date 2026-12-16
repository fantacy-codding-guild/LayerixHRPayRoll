import { Company, Req, User } from "./models";
import { teamFilter } from "./scope";
import { canAct } from "./workflow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Requests a person can see in their inbox. canAct tells whether the decision buttons apply. */
export async function inboxFor(u: A, ty?: string) {
  const co = await Company.findById(u.cid).select("mail");
  const esc = co?.mail?.escalateDays ?? 3;
  let reqs: A[] = [];
  if (u.role === "hr") {
    const f: A = { cid: u.cid, $or: [{ st: "pending" }, { ty: "help", st: { $in: ["open", "answered"] } }] };
    if (ty) f.ty = ty;
    reqs = await Req.find(f).sort({ createdAt: 1 }).limit(500);
  } else if (u.role === "emp") {
    const ids = (await User.find(teamFilter(u)).select("_id").lean()).map((x: A) => x._id);
    if (!ids.length) return [];
    reqs = await Req.find({ cid: u.cid, uid: { $in: ids }, st: "pending", ty: ty && ty !== "help" ? ty : { $ne: "help" } }).sort({ createdAt: 1 }).limit(500);
  } else return [];
  const emps = new Map((await User.find({ _id: { $in: reqs.map((r) => r.uid) } }).select("name eid dept branch mgr email").lean()).map((e: A) => [String(e._id), e]));
  return reqs.map((r) => {
    const e = emps.get(String(r.uid));
    return { r, e, act: !!e && canAct(u, r, e, esc) };
  });
}
