/**
 * Phase 8.3: who sets check-in locations, and which locations apply to whom.
 * Anyone holding "attendance.sites" sets locations for the part of the company their grant covers:
 *   HR / owner (company-wide)        a location for everyone, or for any branch, department or team
 *   branch / department manager      their branch or department
 *   team lead                        their team
 *   line manager (direct reports)    their own reports
 * A small company with no branches, departments or teams just uses company-wide locations; nothing else is needed.
 */
import { z } from "zod";
import { Branch, Department, GeoSite, Team } from "./models";
import { can, unitOf, type Actor, type Target } from "./permissions";
import { HttpError } from "./api";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type SiteScope = "company" | "branch" | "dept" | "team" | "mgr";
export type Choice = { scope: SiteScope; unitId?: string; name?: string; label: string };
const PERM = "attendance.sites" as const;

export const siteZ = z.object({
  name: z.string().trim().min(2, "Give the location a name").max(60),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  r: z.number().int().min(30, "Radius at least 30 m").max(2000, "Radius at most 2 km"),
  scope: z.enum(["company", "branch", "dept", "team", "mgr"]), unitId: z.string().max(24).optional(), unitName: z.string().max(80).optional(),
});
const s = (v: unknown) => (v ? String(v) : null);

/** The people a location is for, as a permission target (no id, so only unit and manager grants match). */
export function siteTarget(x: A): Target {
  if (x.scope === "company") return {};
  return { branchId: s(x.branchId), branch: x.branch ?? null, deptId: s(x.deptId), dept: x.dept ?? null, teamId: s(x.teamId), mgr: s(x.mgr) };
}
/** Company scope needs a company-wide grant: a target with no fields is covered by nothing narrower. */
export const canSite = (actor: Actor, x: A) => can(actor, PERM, siteTarget(x)) && (x.scope !== "company" || actor.grants.some((g) => g.perms.includes(PERM) && g.scope === "company"));

/** The same key the choice list uses, so editing a location preselects its group. */
export const choiceKey = (x: A) =>
  x.scope === "company" ? "company:" : x.scope === "mgr" ? `mgr:${x.mgr}` : `${x.scope}:${s(x.branchId ?? x.deptId ?? x.teamId) ?? x.branch ?? x.dept ?? ""}`;

/** What this person may pick when adding a location. */
export async function choicesFor(actor: Actor, cid: unknown): Promise<Choice[]> {
  const gs = actor.grants.filter((g) => g.perms.includes(PERM) && g.scope !== "self");
  if (!gs.length) return [];
  const out = new Map<string, Choice>();
  const add = (c: Choice) => out.set(`${c.scope}:${c.unitId ?? c.name ?? ""}`, c);
  const [branches, depts, teams]: A[][] = await Promise.all([
    Branch.find({ cid, active: { $ne: false } }).select("name").sort({ name: 1 }).lean(),
    Department.find({ cid, active: { $ne: false } }).select("name").sort({ name: 1 }).lean(),
    Team.find({ cid, active: { $ne: false } }).select("name").sort({ name: 1 }).lean(),
  ]);
  if (gs.some((g) => g.scope === "company")) {
    add({ scope: "company", label: "Everyone in the company" });
    for (const b of branches) add({ scope: "branch", unitId: String(b._id), name: b.name, label: `Branch: ${b.name}` });
    for (const d of depts) add({ scope: "dept", unitId: String(d._id), name: d.name, label: `Department: ${d.name}` });
    for (const t of teams) add({ scope: "team", unitId: String(t._id), name: t.name, label: `Team: ${t.name}` });
  }
  for (const g of gs) {
    if (g.direct) { add({ scope: "mgr", unitId: actor.id, label: "My direct reports" }); continue; }
    const u = unitOf(actor, g);
    if (!u) continue;
    if (u.field === "branchId") { const b = branches.find((x) => String(x._id) === u.value); add({ scope: "branch", unitId: u.value, name: b?.name, label: `Branch: ${b?.name ?? "mine"}` }); }
    else if (u.field === "deptId") { const d = depts.find((x) => String(x._id) === u.value); add({ scope: "dept", unitId: u.value, name: d?.name, label: `Department: ${d?.name ?? "mine"}` }); }
    else if (u.field === "teamId") { const t = teams.find((x) => String(x._id) === u.value); add({ scope: "team", unitId: u.value, name: t?.name, label: `Team: ${t?.name ?? "mine"}` }); }
    else if (u.field === "branch") { const b = branches.find((x) => x.name === u.value); add({ scope: "branch", unitId: b ? String(b._id) : undefined, name: u.value, label: `Branch: ${u.value}` }); }
    else if (u.field === "dept") { const d = depts.find((x) => x.name === u.value); add({ scope: "dept", unitId: d ? String(d._id) : undefined, name: u.value, label: `Department: ${u.value}` }); }
  }
  return [...out.values()];
}

/** The stored fields for a chosen scope, checked against the company's units. */
export async function scopeFields(cid: unknown, scope: SiteScope, unitId: string | undefined, name: string | undefined, actor: Actor) {
  if (scope === "company") return { scope, label: "Everyone" };
  if (scope === "mgr") return { scope, mgr: actor.id, label: "Direct reports" }; // always the person's own reports
  const M = scope === "branch" ? Branch : scope === "dept" ? Department : Team;
  const u: A = unitId ? await M.findOne({ _id: unitId, cid }).select("name").lean().catch(() => null) : name && scope !== "team" ? await M.findOne({ cid, name }).select("name").lean() : null;
  if (!u && !(name && scope !== "team")) throw new HttpError(400, "Choose who this location is for");
  const nm = u?.name ?? name;
  if (scope === "branch") return { scope, branchId: u?._id, branch: nm, label: nm };
  if (scope === "dept") return { scope, deptId: u?._id, dept: nm, label: nm };
  return { scope, teamId: u._id, label: nm };
}

/** Locations that apply to this employee: everyone's, their branch's / department's / team's, and their manager's. */
export function sitesForEmp(cid: unknown, e: A) {
  const or: A[] = [{ scope: "company" }];
  if (e.branchId) or.push({ scope: "branch", branchId: e.branchId });
  if (e.branch) or.push({ scope: "branch", branch: e.branch });
  if (e.deptId) or.push({ scope: "dept", deptId: e.deptId });
  if (e.dept) or.push({ scope: "dept", dept: e.dept });
  if (e.teamId) or.push({ scope: "team", teamId: e.teamId });
  if (e.mgr) or.push({ scope: "mgr", mgr: e.mgr });
  return GeoSite.find({ cid, $or: or }).select("name lat lng r").lean<{ name: string; lat: number; lng: number; r: number }[]>();
}
