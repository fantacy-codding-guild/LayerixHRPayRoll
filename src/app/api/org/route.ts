import { db } from "@/lib/db";
import { Branch, Department, Role, Team, User, UserRole } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ensureSystemRoles, loadActor } from "@/lib/org";
import { ensureOrgV2 } from "@/lib/orgauto";
import { hasCompanyWide, LOCKED_ROLE, PERM_LABEL, PERMS, SCOPE_LABEL, SCOPES } from "@/lib/permissions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Everything the Organisation screen needs in one call. The first call also turns old branch / department names into records.
export const GET = handler(async () => {
  const u = await requireUser();
  const actor = await loadActor(u);
  const canOrg = hasCompanyWide(actor, "settings.edit"), canRoles = hasCompanyWide(actor, "role.manage");
  if (!canOrg && !canRoles) throw new HttpError(403, "Not allowed");
  await db();
  await ensureOrgV2(u);
  await ensureSystemRoles(u.cid);
  const cid = u.cid;
  const [branches, departments, teams, roles, rows, people]: A[] = await Promise.all([
    Branch.find({ cid }).sort({ isMain: -1, name: 1 }).lean(),
    Department.find({ cid }).sort({ name: 1 }).lean(),
    Team.find({ cid }).sort({ name: 1 }).lean(),
    Role.find({ cid }).sort({ system: -1, name: 1 }).lean(),
    UserRole.find({ cid }).lean(),
    User.find({ cid, exited: { $ne: true }, deletedAt: { $exists: false } }).select("name eid role branchId deptId teamId").sort({ name: 1 }).limit(5000).lean(),
  ]);
  const count = (field: string) => {
    const m = new Map<string, number>();
    for (const p of people) if (p[field]) m.set(String(p[field]), (m.get(String(p[field])) ?? 0) + 1);
    return m;
  };
  const [nb, nd, nt] = [count("branchId"), count("deptId"), count("teamId")];
  const held = new Map<string, number>();
  for (const r of rows) held.set(String(r.roleId), (held.get(String(r.roleId)) ?? 0) + 1);
  return ok({
    canOrg, canRoles,
    branches: branches.map((b: A) => ({ ...b, people: nb.get(String(b._id)) ?? 0 })),
    departments: departments.map((d: A) => ({ ...d, people: nd.get(String(d._id)) ?? 0 })),
    teams: teams.map((t: A) => ({ ...t, people: nt.get(String(t._id)) ?? 0 })),
    roles: roles.map((r: A) => ({ ...r, locked: r.key === LOCKED_ROLE, holders: held.get(String(r._id)) ?? 0 })),
    assignments: rows,
    people: people.map((p: A) => ({ id: String(p._id), name: p.name, eid: p.eid, role: p.role, teamId: p.teamId ? String(p.teamId) : null })),
    perms: PERMS.map((p) => ({ key: p, label: PERM_LABEL[p] })),
    scopes: SCOPES.map((s) => ({ key: s, label: SCOPE_LABEL[s] })),
  });
});
