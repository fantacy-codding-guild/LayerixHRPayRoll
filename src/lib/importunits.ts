// Employee import: branches and departments named in the file that don't exist yet are created automatically.
// Names match ignoring case and extra spaces, and the existing spelling wins ("bengaluru hq" -> "Bengaluru HQ").
//   - Before the organisation migration (orgV2 false) they are added to the company's name lists (Settings page).
//   - After it, real Branch / Department records are made through saveOrg, the same path as the Organisation page
//     (unique names, audit rows). The first branch becomes the main branch, in the company's state.
import { Branch, Company, Department } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { saveOrg } from "./orgservice";
import { branchZ, deptZ } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const key = (s: string) => tidy(s).toLowerCase();

export type UnitPlan = {
  v2: boolean;
  state?: string;
  branch: (name: string) => string; // the name to store: the existing spelling, or the tidied new one
  dept: (name: string) => string;
  newBranches: string[];
  newDepts: string[];
};

/** What the file's branch / department names map to, and which ones are new. Reads only. */
export async function planUnits(cid: unknown, branches: string[], depts: string[]): Promise<UnitPlan> {
  const co: A = await Company.findById(cid).select("orgV2 branches departments state").lean();
  const v2 = !!co?.orgV2;
  const haveB: string[] = v2 ? (await Branch.find({ cid }).select("name").lean()).map((x: A) => x.name) : co?.branches ?? [];
  const haveD: string[] = v2 ? (await Department.find({ cid }).select("name").lean()).map((x: A) => x.name) : co?.departments ?? [];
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
  const b = build(haveB, branches), d = build(haveD, depts);
  return { v2, state: co?.state, branch: b.pick, dept: d.pick, newBranches: b.added, newDepts: d.added };
}

/** Creates the new branches and departments of a plan. */
export async function createUnits(u: SessionUser, plan: UnitPlan) {
  if (!plan.newBranches.length && !plan.newDepts.length) return;
  if (plan.v2) {
    if (plan.newBranches.length && !plan.state) throw new HttpError(400, "Set the company's state under Company details first: a new branch needs it for professional tax");
    let noMain = !(await Branch.exists({ cid: u.cid, isMain: true }));
    for (const name of plan.newBranches) {
      await saveOrg(u, "branches", branchZ.parse({ name, state: plan.state, isMain: noMain }));
      noMain = false;
    }
    for (const name of plan.newDepts) await saveOrg(u, "departments", deptZ.parse({ name }));
    return;
  }
  await Company.updateOne({ _id: u.cid }, { $addToSet: { branches: { $each: plan.newBranches }, departments: { $each: plan.newDepts } } });
  const parts = [plan.newBranches.length && `branches ${plan.newBranches.join(", ")}`, plan.newDepts.length && `departments ${plan.newDepts.join(", ")}`].filter(Boolean);
  await audit(u, "update", "settings", u.cid, `Added by employee import: ${parts.join("; ")}`);
}
