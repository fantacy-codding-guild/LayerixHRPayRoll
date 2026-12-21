// Reporting lines (R4). Pure code, unit-tested in tests/permissions.test.mjs.
// Chain for an employee: explicit manager (User.mgr) -> team lead -> department head -> branch head -> main branch head.
// The employee never appears in their own chain, and nobody appears twice.

type Id = string;
export type OrgUnits = {
  teams: Map<Id, { lead?: Id | null; deptId?: Id | null }>;
  depts: Map<Id, { head?: Id | null; branchId?: Id | null }>;
  branches: Map<Id, { head?: Id | null; isMain?: boolean }>;
};
export type Person = { id: Id; mgr?: Id | null; teamId?: Id | null; deptId?: Id | null; branchId?: Id | null };
export type Link = { uid: Id; via: "manager" | "team_lead" | "dept_head" | "branch_head" | "main_head" };

const s = (v: unknown) => (v ? String(v) : "");

const LEVEL: Record<Link["via"], number> = { manager: 0, team_lead: 1, dept_head: 2, branch_head: 3, main_head: 4 };

export function reportingChain(p: Person, o: OrgUnits): Link[] {
  const me = s(p.id);
  const team = p.teamId ? o.teams.get(s(p.teamId)) : undefined;
  const deptId = s(p.deptId) || s(team?.deptId);
  const dept = deptId ? o.depts.get(deptId) : undefined;
  const branchId = s(p.branchId) || s(dept?.branchId);
  const mains = [...o.branches.values()].filter((b) => b.isMain);
  const units: [unknown, Link["via"]][] = [
    [team?.lead, "team_lead"], [dept?.head, "dept_head"], [branchId ? o.branches.get(branchId)?.head : null, "branch_head"], ...mains.map((b) => [b.head, "main_head"] as [unknown, Link["via"]]),
  ];
  // The highest level this person heads themselves: unit heads at or below it are junior to them and are skipped.
  // (A branch head who is also listed in a department must not be approved by that department's head.)
  const own = Math.max(0, ...units.filter(([uid]) => s(uid) === me).map(([, via]) => LEVEL[via]));
  const out: Link[] = [];
  const push = (uid: unknown, via: Link["via"]) => {
    const id = s(uid);
    if (id && id !== me && !out.some((l) => l.uid === id)) out.push({ uid: id, via });
  };
  push(p.mgr, "manager"); // set explicitly by HR, so always respected
  for (const [uid, via] of units) if (LEVEL[via] > own) push(uid, via);
  return out;
}

/** Who this person reports to: their explicit manager, else the nearest unit head above them. */
export const effectiveManager = (p: Person, o: OrgUnits): Link | null => reportingChain(p, o)[0] ?? null;
