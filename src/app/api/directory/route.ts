import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadUnits } from "@/lib/org";
import { effectiveManager } from "@/lib/reporting";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const s = (v: unknown) => (v ? String(v) : null);

// Work contact details only (no phone, no salary). Used by the directory and the org chart.
// mgr = the explicit manager, else the nearest unit head above them (team lead, dept head, branch head, main branch head).
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const [items, units] = await Promise.all([
    User.find({ cid: u.cid, role: "emp", exited: { $ne: true } }).select("name eid desig dept branch email mgr teamId deptId branchId").sort({ name: 1 }).limit(3000).lean(),
    loadUnits(u.cid),
  ]);
  const listed = new Set(items.map((e: A) => String(e._id)));
  return ok({
    items: items.map((e: A) => {
      const rep = effectiveManager({ id: String(e._id), mgr: s(e.mgr), teamId: s(e.teamId), deptId: s(e.deptId), branchId: s(e.branchId) }, units);
      const mgr = rep && listed.has(rep.uid) ? rep.uid : null; // only point at someone the chart can show
      return { id: String(e._id), name: e.name, eid: e.eid, desig: e.desig, dept: e.dept, branch: e.branch, email: e.email, mgr, via: mgr ? rep!.via : null };
    }),
  });
});
