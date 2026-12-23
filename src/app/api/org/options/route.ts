import { db } from "@/lib/db";
import { Branch, Department, Team, User } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { reachFilter, requirePerm, targetOf } from "@/lib/org";
import { can, hasCompanyWide } from "@/lib/permissions";
import { ensureOrgV2 } from "@/lib/orgauto";
import { positionOf } from "@/lib/position";
import { oidZ } from "@/lib/validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const s = (v: unknown) => (v ? String(v) : null);

// What the employee form can choose from: branches, departments and teams with their current heads, and who people can
// report to. A branch HR gets only their own branches and people.
// ?account=<id>: also the login-only HR / Finance / owner account that is being turned into an employee.
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("employee.edit");
  await db();
  await ensureOrgV2(u);
  const all = hasCompanyWide(actor, "employee.edit"), roles = hasCompanyWide(actor, "role.manage");
  const cid = u.cid, live = { cid, exited: { $ne: true }, deletedAt: { $exists: false } };
  const [branches, departments, teams, people]: A[] = await Promise.all([
    Branch.find({ cid, active: true }).select("name isMain head state").sort({ isMain: -1, name: 1 }).lean(),
    Department.find({ cid, active: true }).select("name branchId head").sort({ name: 1 }).lean(),
    Team.find({ cid, active: true }).select("name deptId lead").sort({ name: 1 }).lean(),
    User.find(all ? live : { ...live, role: "emp", ...reachFilter(actor, "employee.edit") }).select("name eid role desig").sort({ name: 1 }).limit(5000).lean(),
  ]);
  const heads = new Map((await User.find({ cid, _id: { $in: [...branches, ...departments].map((x: A) => x.head).concat(teams.map((t: A) => t.lead)).filter(Boolean) } }).select("name").lean()).map((x: A) => [String(x._id), x.name]));
  const head = (id: unknown) => (id && heads.has(String(id)) ? { id: String(id), name: heads.get(String(id)) } : null);
  const seenB = branches.filter((b: A) => all || can(actor, "employee.edit", targetOf({ branchId: b._id, branch: b.name })));
  const ok1 = new Set(seenB.map((b: A) => String(b._id)));
  const seenD = departments.filter((d: A) => all || can(actor, "employee.edit", targetOf({ deptId: d._id, dept: d.name })) || !d.branchId || ok1.has(String(d.branchId)));
  const ok2 = new Set(seenD.map((d: A) => String(d._id)));

  const id = new URL(req.url).searchParams.get("account");
  let account = null;
  if (id) {
    if (!roles) throw new HttpError(403, "Not allowed");
    const x: A = await User.findOne({ ...live, _id: oidZ.parse(id), role: { $in: ["hr", "md", "fin"] } }).select("name email role bscope active").lean();
    if (!x) throw new HttpError(404, "Account not found");
    account = { id: String(x._id), name: x.name, email: x.email, active: !!x.active, position: await positionOf(cid, x) };
  }
  return ok({
    branches: seenB.map((b: A) => ({ id: String(b._id), name: b.name, isMain: !!b.isMain, state: b.state ?? "", head: head(b.head) })),
    departments: seenD.map((d: A) => ({ id: String(d._id), name: d.name, branchId: s(d.branchId), head: head(d.head) })),
    teams: teams.filter((t: A) => ok2.has(String(t.deptId))).map((t: A) => ({ id: String(t._id), name: t.name, deptId: String(t.deptId), head: head(t.lead) })),
    people: people.map((p: A) => ({ id: String(p._id), name: p.name, eid: p.eid ?? "", note: p.role === "emp" ? p.desig ?? "" : "login-only account" })),
    can: { roles, units: hasCompanyWide(actor, "settings.edit"), all, pay: can(actor, "salary.view") }, account,
  });
});
