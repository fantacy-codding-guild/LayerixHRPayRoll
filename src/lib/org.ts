// Server side of the permission model: loads a user's grants and turns them into checks and Mongo filters.
// The rules themselves are pure and live in lib/permissions.ts.
import { Types } from "mongoose";
import { db } from "./db";
import { Branch, Company, Department, Role, Team, User, UserRole } from "./models";
import { HttpError } from "./api";
import { dropAllSessions, dropSession, requireUser, type SessionUser } from "./auth";
import { can, hasCompanyWide, holdsRole, legacyGrants, LOCKED_ROLE, PERMS, reach, SENSITIVE_PERMS, SYSTEM_ROLES, type Actor, type Grant, type Perm, type Scope, type Target } from "./permissions";
import type { OrgUnits } from "./reporting";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const s = (v: unknown) => (v ? String(v) : null);

/** Creates any missing system role for the company. Safe to call often: it only writes when a role is missing. */
export async function ensureSystemRoles(cid: unknown) {
  const have = new Set((await Role.find({ cid, system: true }).select("key").lean()).map((r: A) => r.key));
  const missing = SYSTEM_ROLES.filter((r) => !have.has(r.key));
  for (const r of missing) {
    await Role.updateOne({ cid, key: r.key }, { $setOnInsert: { cid, key: r.key, name: r.name, system: true, perms: r.perms, defaultScope: r.defaultScope } }, { upsert: true }).catch((e: A) => {
      if (e?.code !== 11000) throw e; // a custom role already uses this name: leave it, the system role is skipped
    });
  }
  // HR Admin always holds every permission, including ones added in later versions (writes only when one is missing)
  await Role.updateOne({ cid, key: LOCKED_ROLE, perms: { $not: { $all: [...PERMS] } } }, { $addToSet: { perms: { $each: [...PERMS] } } });
  // one-time upgrades of other seeded roles (applied once, so if HR later removes the permission it stays removed)
  await Role.updateOne({ cid, key: "finance", system: true, upg: { $not: { $gte: 1 } } }, { $addToSet: { perms: "payroll.schedule" }, $set: { upg: 1 } });
  await Role.updateOne({ cid, key: "finance", system: true, upg: { $lt: 2 } }, { $addToSet: { perms: { $each: ["document.view", "storage.manage"] } }, $set: { upg: 2 } });
  // Phase 8.3: managers, team leads and the owner set check-in locations for the people they manage
  await Role.updateMany({ cid, system: true, key: { $in: ["md", "main_branch_manager", "branch_manager", "dept_manager", "team_lead"] }, sitesUpg: { $ne: 1 } },
    { $addToSet: { perms: "attendance.sites" }, $set: { sitesUpg: 1 } });
}

// Grants are cached briefly, like the session. Changing a role or an assignment calls dropGrants. The session caches which
// pages a person may use (acc), which comes from the grants, so both are forgotten together.
const cache = new Map<string, { a: Actor; exp: number }>();
export const dropGrants = (uid?: unknown) => {
  if (uid === undefined) { cache.clear(); dropAllSessions(); }
  else { cache.delete(String(uid)); dropSession(String(uid)); }
};

export async function loadActor(u: SessionUser): Promise<Actor> {
  const key = String(u._id);
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.a;
  await db();
  const [co, rows, hasReports] = await Promise.all([
    Company.findById(u.cid).select("orgV2").lean() as Promise<A>,
    UserRole.find({ cid: u.cid, uid: u._id }).lean(),
    User.exists({ cid: u.cid, mgr: u._id, exited: { $ne: true } }),
  ]);
  await ensureSystemRoles(u.cid);
  const roles = await Role.find({ cid: u.cid }).select("key name perms").lean();
  const byId = new Map(roles.map((r: A) => [String(r._id), r]));
  const byKey = new Map(roles.filter((r: A) => r.key).map((r: A) => [r.key, r]));
  const grants: Grant[] = legacyGrants(u, { orgV2: !!co?.orgV2, hasReports: !!hasReports, perms: (k) => byKey.get(k)?.perms ?? SYSTEM_ROLES.find((r) => r.key === k)?.perms ?? [] });
  for (const row of rows as A[]) {
    const r = byId.get(String(row.roleId));
    if (r) grants.push({ role: r.key || String(r._id), perms: r.perms ?? [], scope: row.scope as Scope, scopeId: s(row.scopeId) });
  }
  const a: Actor = { id: key, branchId: s(u.branchId), deptId: s(u.deptId), teamId: s(u.teamId), grants };
  if (cache.size > 5000) cache.clear();
  cache.set(key, { a, exp: Date.now() + 20_000 });
  return a;
}

/**
 * Mongo filter for the active people who count as staff for required two-step login: the HR / Finance / owner role
 * fields, plus anyone a role grants a sensitive permission beyond their own records (the same rule as holdsSensitive).
 */
export async function sensitiveStaffFilter(cid: unknown) {
  await ensureSystemRoles(cid);
  const roles = await Role.find({ cid }).select("key perms").lean();
  const sens = (roles as A[]).filter((r) => (r.perms ?? []).some((p: string) => (SENSITIVE_PERMS as readonly string[]).includes(p)));
  const keys = new Set(sens.map((r) => r.key).filter(Boolean));
  const uids = await UserRole.distinct("uid", { cid, roleId: { $in: sens.map((r) => r._id) }, scope: { $ne: "self" } });
  const or: Record<string, unknown>[] = [{ role: { $in: ["hr", "fin", "md"] } }, { fin: true }, { _id: { $in: uids } }];
  // grants implied by older fields (lib/permissions legacyGrants), if HR gave those system roles a sensitive permission
  if (keys.has("team_lead")) or.push({ _id: { $in: await User.distinct("mgr", { cid, exited: { $ne: true }, mgr: { $ne: null } }) } });
  if (keys.has("dept_manager")) or.push({ mscope: "dept" });
  if (keys.has("branch_manager")) or.push({ mscope: "branch" });
  return { $or: or, active: true, exited: { $ne: true } };
}

/**
 * Active people who hold a role (system key or custom role id), however they came by it: the account type, an older flag
 * or a role assignment. Pass `emp` to keep only those whose role covers that employee (a branch HR covers their branches).
 */
export async function roleHolders(cid: unknown, role: string, emp?: A): Promise<{ id: string; email: string; actor: Actor }[]> {
  const r: A = await Role.findOne({ cid, ...(/^[0-9a-f]{24}$/.test(role) ? { _id: role } : { key: role }) }).select("_id").lean();
  const uids = r ? await UserRole.distinct("uid", { cid, roleId: r._id }) : [];
  const or: A[] = [{ _id: { $in: uids } }];
  if (role === "hr_admin") or.push({ role: "hr" });
  if (role === "md") or.push({ role: "md" });
  if (role === "finance") or.push({ role: "fin" }, { fin: true });
  if (role === "dept_manager") or.push({ mscope: "dept" });
  if (role === "branch_manager") or.push({ mscope: "branch" });
  const list: A[] = await User.find({ cid, active: true, exited: { $ne: true }, deletedAt: { $exists: false }, $or: or })
    .select("cid role name email dept branch mscope bscope fin branchId deptId teamId").lean();
  const out = [];
  for (const x of list) {
    const actor = await loadActor(x);
    if (emp ? holdsRole(actor, role, targetOf(emp)) : actor.grants.some((g) => g.role === role && g.scope !== "self")) out.push({ id: String(x._id), email: x.email as string, actor });
  }
  return out;
}

/** Signed-in user who holds `perm` at some scope. Use `assertCan` / `reachFilter` to limit which records. */
export async function requirePerm(perm: Perm) {
  const u = await requireUser();
  const actor = await loadActor(u);
  if (!can(actor, perm)) throw new HttpError(403, "Not allowed");
  return { u, actor };
}

export const targetOf = (e: A): Target => ({
  id: s(e?._id), mgr: s(e?.mgr), branchId: s(e?.branchId), deptId: s(e?.deptId), teamId: s(e?.teamId), branch: e?.branch ?? null, dept: e?.dept ?? null,
});

/** 404 (not 403, so ids can't be probed) unless `perm` covers this employee record. */
export function assertCan(actor: Actor, perm: Perm, e: A) {
  if (!e || !can(actor, perm, targetOf(e))) throw new HttpError(404, "Not found");
}

/** A scoped editor may only name a manager they can already reach (company-wide editors may pick anyone in the company). */
export async function assertMgrInReach(actor: Actor, cid: unknown, mgr?: string | null) {
  if (!mgr || hasCompanyWide(actor, "employee.edit")) return;
  const m = await User.findOne({ _id: mgr, cid }).select("_id mgr branchId deptId teamId branch dept").lean();
  if (!m || !can(actor, "employee.edit", targetOf(m))) throw new HttpError(403, "You can only choose a manager within your own scope");
}

const oid = (v: string) => (Types.ObjectId.isValid(v) ? new Types.ObjectId(v) : v);

/** Mongo filter on the users collection for the records `perm` lets the actor see. Combine with { cid }. */
export function reachFilter(actor: Actor, perm: Perm): Record<string, unknown> {
  const r = reach(actor, perm);
  if (r === "all") return {};
  if (r === "none") return { _id: { $in: [] } };
  return { $or: r.map((c) => ({ [c.field]: c.field === "branch" || c.field === "dept" ? c.value : oid(c.value) })) };
}

// ---------------- units ----------------
export async function loadUnits(cid: unknown): Promise<OrgUnits> {
  const [teams, depts, branches] = await Promise.all([
    Team.find({ cid, active: true }).select("lead deptId").lean(),
    Department.find({ cid, active: true }).select("head branchId").lean(),
    Branch.find({ cid, active: true }).select("head isMain").lean(),
  ]);
  return {
    teams: new Map(teams.map((t: A) => [String(t._id), { lead: s(t.lead), deptId: s(t.deptId) }])),
    depts: new Map(depts.map((d: A) => [String(d._id), { head: s(d.head), branchId: s(d.branchId) }])),
    branches: new Map(branches.map((b: A) => [String(b._id), { head: s(b.head), isMain: !!b.isMain }])),
  };
}

/**
 * Resolves the ids that go with an employee's branch / department name strings (the employee form still sends names).
 * A department name is matched in the employee's branch first, then among company-wide departments.
 */
export async function resolveUnitIds(cid: unknown, branch?: string, dept?: string) {
  const b = branch ? await Branch.findOne({ cid, name: branch }).select("_id").lean() as A : null;
  let d: A = null;
  if (dept) {
    const list = await Department.find({ cid, name: dept }).select("_id branchId").lean();
    d = list.find((x: A) => b && String(x.branchId) === String(b._id)) ?? list.find((x: A) => !x.branchId) ?? (list.length === 1 ? list[0] : null);
  }
  return { branchId: b?._id ?? null, deptId: d?._id ?? null };
}

/**
 * Where a person sits. Names must match the Organisation screen (so a typing mistake can't start a second list), and a
 * team decides the department when none is given.
 */
export async function placeIn(cid: unknown, p: { branch?: string; dept?: string; teamId?: string | null }) {
  const team: A = p.teamId ? await Team.findOne({ _id: p.teamId, cid, active: true }).select("deptId").lean() : null;
  if (p.teamId && !team) throw new HttpError(400, "Team not found");
  let { dept } = p;
  if (team && !dept) dept = (await Department.findById(team.deptId).select("name").lean() as A)?.name;
  const ids = await resolveUnitIds(cid, p.branch, dept);
  if (p.branch && !ids.branchId) throw new HttpError(400, `There is no branch called "${p.branch}". Add it under Organisation first.`);
  if (dept && !ids.deptId) throw new HttpError(400, `There is no department called "${dept}" for this branch. Add it under Organisation first.`);
  if (team && String(team.deptId) !== String(ids.deptId)) throw new HttpError(400, "That team belongs to another department");
  return { branch: p.branch ?? "", dept: dept ?? "", ...ids, teamId: team?._id ?? null };
}

/** Units this person heads, so they can't be marked as left until someone else takes over. */
export async function unitsHeadedBy(cid: unknown, uid: unknown) {
  const [b, d, t] = await Promise.all([
    Branch.find({ cid, head: uid, active: true }).select("name").lean(),
    Department.find({ cid, head: uid, active: true }).select("name").lean(),
    Team.find({ cid, lead: uid, active: true }).select("name").lean(),
  ]);
  return [...b.map((x: A) => `branch ${x.name}`), ...d.map((x: A) => `department ${x.name}`), ...t.map((x: A) => `team ${x.name}`)];
}

/** Keeps the old string lists (Company.branches / departments) in step for screens that still read them. */
export async function syncCompanyLists(cid: unknown) {
  const [b, d] = await Promise.all([
    Branch.find({ cid, active: true }).select("name").sort({ name: 1 }).lean(),
    Department.find({ cid, active: true }).select("name").sort({ name: 1 }).lean(),
  ]);
  await Company.updateOne({ _id: cid }, { $set: { branches: b.map((x: A) => x.name), departments: [...new Set(d.map((x: A) => x.name))] } });
}

/**
 * Head of a unit gets the matching system role on that unit, automatically (src "head").
 * Called whenever a head / lead changes; removes the grant from the previous head.
 */
export async function syncHeadGrant(cid: unknown, by: unknown, kind: "branch" | "dept" | "team", unitId: unknown, head: unknown, isMain = false) {
  await ensureSystemRoles(cid);
  const key = kind === "team" ? "team_lead" : kind === "dept" ? "dept_manager" : isMain ? "main_branch_manager" : "branch_manager";
  const scope: Scope = kind === "team" ? "team" : kind;
  const role: A = await Role.findOne({ cid, key }).select("_id").lean();
  // unit ids are unique ObjectIds, so scopeId alone identifies the unit (the main branch row is stored at company scope)
  const old = await UserRole.find({ cid, src: "head", scopeId: unitId }).lean();
  for (const o of old as A[]) dropGrants(o.uid);
  await UserRole.deleteMany({ cid, src: "head", scopeId: unitId });
  if (!role || !head) return;
  // The main branch manager oversees the whole company; everyone else is limited to the unit they head.
  const asCompany = key === "main_branch_manager";
  await UserRole.create({ cid, uid: head, roleId: role._id, scope: asCompany ? "company" : scope, scopeId: unitId, src: "head", by });
  dropGrants(head);
}
