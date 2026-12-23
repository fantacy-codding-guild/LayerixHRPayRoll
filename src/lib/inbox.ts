import { Company, Delegation, Req, User } from "./models";
import { isManagerOf, teamFilter } from "./scope";
import type { SessionUser } from "./auth";
import { holdsRole, widest, type Actor, type Perm } from "./permissions";
import { db } from "./db";
import { todayIST } from "./dates";
import { targetOf } from "./org";
import { actCtx, canActOn } from "./workflow";
import { managerPerm } from "./approvals";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Does this person decide requests? Line managers, unit heads, holders of an approval role, or someone standing in for one. */
export async function approvesFor(u: SessionUser, actor: Actor) {
  const over = (p: Perm) => (widest(actor, p) ?? "self") !== "self";
  if (over("leave.approve") || over("expense.approve") || over("attendance.fill")) return true;
  await db();
  const today = todayIST();
  return !!(await Delegation.exists({ cid: u.cid, toUid: u._id, fromDate: { $lte: today }, toDate: { $gte: today } }));
}

/** Requests a person can see in their inbox. canAct tells whether the decision buttons apply. */
export async function inboxFor(u: SessionUser, ty?: string) {
  const co = await Company.findById(u.cid).select("mail");
  const esc: number = co?.mail?.escalateDays ?? 3;
  const ctx = await actCtx(u);
  let reqs: A[] = [];
  const typeF = ty && ty !== "help" ? ty : { $ne: "help" };
  const hr = u.acc.hr; // branch HR too: the filter at the end keeps only the people their role covers
  if (hr) {
    const f: A = { cid: u.cid, $or: [{ st: "pending" }, { ty: "help", st: { $in: ["open", "answered"] } }] };
    if (ty) f.ty = ty;
    reqs = await Req.find(f).sort({ createdAt: 1 }).limit(500);
  } else {
    // pending requests where: the current approver was snapshotted as me or someone I'm delegated for,
    // a group step names a role I hold, or (old-style) the requester is in my team
    const me = [u._id, ...[...new Set(ctx.delegations.map((d) => d.fromUid))]];
    const roles = [...new Set(ctx.actor.grants.map((g) => g.role))];
    const team = (await User.find({ $or: [teamFilter(u.cid, ctx.actor, "leave.approve"), teamFilter(u.cid, ctx.actor, "expense.approve"), teamFilter(u.cid, ctx.actor, "attendance.fill")] }).select("_id").lean()).map((x: A) => x._id);
    reqs = await Req.find({
      cid: u.cid, st: "pending", ty: typeF,
      $or: [
        { steps: { $elemMatch: { st: "pending", uid: { $in: me } } } },
        { steps: { $elemMatch: { st: "pending", role: { $in: roles } } } },
        ...(team.length ? [{ uid: { $in: team } }] : []),
      ],
    }).sort({ createdAt: 1 }).limit(500);
  }
  const emps = new Map((await User.find({ _id: { $in: reqs.map((r) => r.uid) } }).select("name eid dept branch mgr email branchId deptId teamId").lean()).map((e: A) => [String(e._id), e]));
  const mine = new Set([String(u._id), ...ctx.delegations.map((d) => d.fromUid)]);
  return reqs.map((r) => {
    const e = emps.get(String(r.uid));
    const c = e ? canActOn(u, r, e, ctx, esc) : { ok: false };
    return { r, e, act: c.ok, onBehalfOf: c.onBehalfOf };
  }).filter(({ r, e, act }) => {
    if (act) return true;
    if (!e) return hr && u.acc.hrAll;
    if (hr && holdsRole(ctx.actor, "hr_admin", targetOf(e))) return true; // HR for this person
    const pending = r.steps.filter((s: A) => s.st === "pending");
    if (pending.some((s: A) => s.uid && mine.has(String(s.uid)))) return true;           // named approver of a later step
    if (pending.some((s: A) => s.role && holdsRole(ctx.actor, s.role, targetOf(e)))) return true; // role held at a scope covering the requester
    return isManagerOf(ctx.actor, e, managerPerm(r.ty)); // their manager or unit head
  });
}
