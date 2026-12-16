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
