// Which employees a manager may see/act for: direct reports always; plus the whole department or branch when scoped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export function teamFilter(u: A) {
  const or: A[] = [{ mgr: u._id }];
  if (u.mscope === "dept" && u.dept) or.push({ dept: u.dept });
  if (u.mscope === "branch" && u.branch) or.push({ branch: u.branch });
  return { cid: u.cid, role: "emp", exited: { $ne: true }, _id: { $ne: u._id }, $or: or };
}

export function isManagerOf(actor: A, e: A) {
  if (!e || String(actor._id) === String(e._id)) return false; // nobody approves their own request
  if (e.mgr && String(e.mgr) === String(actor._id)) return true;
  if (actor.mscope === "dept" && actor.dept && actor.dept === e.dept) return true;
  if (actor.mscope === "branch" && actor.branch && actor.branch === e.branch) return true;
  return false;
}

import { HttpError } from "./api";
import { db } from "./db";
import { User } from "./models";
import { scopeOf, type SessionUser } from "./auth";

/** Ids of employees a branch-limited HR / finance user may see, or null when they have company-wide access. */
export async function scopedUids(u: SessionUser): Promise<unknown[] | null> {
  const s = scopeOf(u);
  if (!s) return null;
  await db();
  return (await User.find({ cid: u.cid, role: "emp", branch: { $in: s } }).select("_id").lean()).map((x: { _id: unknown }) => x._id);
}

/** 404 when the employee belongs to a branch outside the user's scope. */
export async function assertEmpInScope(u: SessionUser, uid: unknown) {
  const s = scopeOf(u);
  if (!s) return;
  const e = await User.findById(uid).select("branch cid").lean();
  if (!e || String(e.cid) !== String(u.cid) || !s.includes(e.branch)) throw new HttpError(404, "Not found");
}
