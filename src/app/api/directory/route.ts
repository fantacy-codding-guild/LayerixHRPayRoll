import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";

// Work contact details only (no phone, no salary). Used by the directory and the org chart.
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const items = await User.find({ cid: u.cid, role: "emp", exited: { $ne: true } }).select("name eid desig dept branch email mgr").sort({ name: 1 }).limit(3000).lean();
  return ok({ items: items.map((e: { _id: unknown; name: string; eid?: string; desig?: string; dept?: string; branch?: string; email: string; mgr?: unknown }) => ({ id: String(e._id), name: e.name, eid: e.eid, desig: e.desig, dept: e.dept, branch: e.branch, email: e.email, mgr: e.mgr ? String(e.mgr) : null })) });
});
