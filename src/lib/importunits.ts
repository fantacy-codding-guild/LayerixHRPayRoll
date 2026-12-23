// Employee import: branches, departments and teams named in the file that don't exist yet are created automatically,
// through saveOrg, the same path as the Organisation page (unique names, audit rows). Names match ignoring case and extra
// spaces, and the existing spelling wins ("bengaluru hq" -> "Bengaluru HQ"). The first branch becomes the main branch, and
// a new branch gets the company's state (HR corrects it on the Organisation page: professional tax follows it).
import { Branch, Company, Department, Team } from "./models";
import { HttpError } from "./api";
import type { SessionUser } from "./auth";
import { resolveUnitIds } from "./org";
import { saveOrg } from "./orgservice";
import { branchZ, deptZ, teamZ } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const key = (s: string) => tidy(s).toLowerCase();

export type Named = { branch?: string; dept?: string; team?: string };
export type UnitPlan = {
  state?: string;
  branch: (name: string) => string; // the name to store: the existing spelling, or the tidied new one
  dept: (name: string) => string;
  newBranches: string[];
  newDepts: string[];
};

/** What the file's branch / department names map to, and which ones are new. Reads only. */
export async function planUnits(cid: unknown, branches: string[], depts: string[]): Promise<UnitPlan> {
  const [co, bs, ds]: A[] = await Promise.all([
    Company.findById(cid).select("orgV2 branches departments state").lean(),
    Branch.find({ cid }).select("name").lean(), Department.find({ cid }).select("name").lean(),
  ]);
  // before the first conversion (lib/orgauto.ts) the older name lists count too: the real run turns them into records
  const old = (l?: string[]) => (co?.orgV2 ? [] : l ?? []);
  const build = (have: string[], wanted: string[]) => {
    const m = new Map(have.map((n) => [key(n), n]));
    const added: string[] = [];
    for (const w of wanted) {
      const k = key(w);
      if (!k || m.has(k)) continue;
      m.set(k, tidy(w));
      added.push(tidy(w));
    }
    return { pick: (n: string) => m.get(key(n)) ?? tidy(n), added };
  };
  const b = build([...old(co?.branches), ...bs.map((x: A) => x.name)], branches), d = build([...old(co?.departments), ...ds.map((x: A) => x.name)], depts);
  return { state: co?.state, branch: b.pick, dept: d.pick, newBranches: b.added, newDepts: d.added };
}

/** Creates the new branches and departments of a plan. */
export async function createUnits(u: SessionUser, plan: UnitPlan) {
  if (plan.newBranches.length && !plan.state) throw new HttpError(400, "Set the company's state under Company details first: a new branch needs it for professional tax");
  let noMain = plan.newBranches.length > 0 && !(await Branch.exists({ cid: u.cid, isMain: true }));
  for (const name of plan.newBranches) {
    await saveOrg(u, "branches", branchZ.parse({ name, state: plan.state, isMain: noMain }));
    noMain = false;
  }
  for (const name of plan.newDepts) await saveOrg(u, "departments", deptZ.parse({ name }));
}

const teamKey = (r: Named) => `${key(r.branch ?? "")}|${key(r.dept ?? "")}|${key(r.team ?? "")}`;

/** Finds (and with `create`, makes) the team each row names. Teams are matched inside the row's department. */
export async function teamsFor(u: SessionUser, rows: Named[], create: boolean) {
  const ids = new Map<string, string>(), added = new Map<string, string>();
  for (const r of rows) {
    if (!r.team || ids.has(teamKey(r))) continue;
    const { deptId } = await resolveUnitIds(u.cid, r.branch, r.dept);
    const have: A = deptId ? (await Team.find({ cid: u.cid, deptId, active: true }).select("name").lean()).find((t: A) => key(t.name) === key(r.team!)) : null;
    if (have) { ids.set(teamKey(r), String(have._id)); continue; }
    added.set(`${key(r.dept ?? "")}|${key(r.team)}`, `${tidy(r.team)} (${r.dept})`);
    if (create && deptId) ids.set(teamKey(r), String((await saveOrg(u, "teams", teamZ.parse({ name: tidy(r.team), deptId: String(deptId) })))._id));
  }
  return { id: (r: Named) => (r.team ? ids.get(teamKey(r)) : undefined), added: [...added.values()] };
}
