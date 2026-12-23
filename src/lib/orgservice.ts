// Create / update / remove for branches, departments, teams, roles and role assignments (Phase 1 Organisation screen).
// Every change is audited. Renames cascade to the display copies on users so nothing is orphaned.
import { Branch, Company, Department, Role, Team, User, UserRole } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import { dropSession, type SessionUser } from "./auth";
import { dropGrants, ensureSystemRoles, syncCompanyLists, syncHeadGrant } from "./org";
import { isPerm, LOCKED_ROLE, type Scope } from "./permissions";
import { assignZ, branchZ, deptZ, roleZ, teamZ } from "./validate";
import type { z, ZodType } from "zod";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export const KINDS = ["branches", "departments", "teams", "roles", "assignments"] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (k: string): k is Kind => (KINDS as readonly string[]).includes(k);
const SCHEMAS = { branches: branchZ, departments: deptZ, teams: teamZ, roles: roleZ, assignments: assignZ } as const;
/** The request schema for a kind. Typed loosely on purpose: saveOrg dispatches each kind to its own typed function. */
export const schemaOf = (k: Kind): ZodType<unknown> => SCHEMAS[k] as ZodType<unknown>;

const live = { exited: { $ne: true } };

async function assertPerson(cid: unknown, uid: unknown, what: string) {
  if (uid && !(await User.exists({ _id: uid, cid, role: { $in: ["emp", "hr", "fin", "md"] }, ...live }))) throw new HttpError(400, `${what}: person not found or has left`);
}
/** Names are unique per company (and per parent unit), ignoring case and spaces at the ends. The DB index is the backstop. */
async function assertUniqueName(model: A, filter: Record<string, unknown>, name: string, selfId: unknown, label: string) {
  const re = new RegExp(`^\\s*${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  if (await model.exists({ ...filter, name: re, ...(selfId ? { _id: { $ne: selfId } } : {}) })) throw new HttpError(409, `${label} "${name.trim()}" already exists`);
}
async function one(model: A, id: string, cid: unknown, label: string) {
  const d = await model.findOne({ _id: id, cid });
  if (!d) throw new HttpError(404, `${label} not found`);
  return d;
}

/** Someone put in charge of a unit who has no branch / department / team yet joins the one they head. Never moves anyone. */
async function placeHead(cid: unknown, uid: unknown, unit: { branch?: A; dept?: A; team?: A }) {
  const p: A = uid ? await User.findOne({ _id: uid, cid, role: "emp" }).select("branchId deptId teamId").lean() : null;
  if (!p) return;
  const set: A = {};
  if (unit.branch && !p.branchId) Object.assign(set, { branchId: unit.branch._id, branch: unit.branch.name });
  if (unit.dept && !p.deptId) Object.assign(set, { deptId: unit.dept._id, dept: unit.dept.name });
  if (unit.team && !p.teamId && (!p.deptId || String(p.deptId) === String(unit.team.deptId))) set.teamId = unit.team._id;
  if (Object.keys(set).length) await User.updateOne({ _id: p._id }, { $set: set });
}

// ---------------- branches ----------------
async function saveBranch(u: SessionUser, d: z.infer<typeof branchZ>, id?: string) {
  await assertPerson(u.cid, d.head, "Branch head");
  const b = id ? await one(Branch, id, u.cid, "Branch") : new Branch({ cid: u.cid });
  await assertUniqueName(Branch, { cid: u.cid }, d.name, b._id, "A branch named");
  const oldName: string | undefined = id ? b.name : undefined;
  const oldMain = b.isMain;
  // there is always exactly one main branch once one is set: it changes only by marking another branch as main
  if (oldMain && !d.isMain) throw new HttpError(400, "This is the main branch. Mark another branch as main instead.");
  if (d.isMain && !d.active) throw new HttpError(400, "The main branch must stay active");
  if (id && !d.active && b.active) {
    const n = await User.countDocuments({ cid: u.cid, branchId: b._id, ...live });
    if (n) throw new HttpError(409, `Move the ${n} employee(s) in ${b.name} to another branch before deactivating it`);
  }
  // only one main branch: demote the old one, and its head drops from company-wide to branch scope
  const demoted: A[] = d.isMain && !oldMain ? await Branch.find({ cid: u.cid, isMain: true, _id: { $ne: b._id } }).select("_id head").lean() : [];
  if (demoted.length) await Branch.updateMany({ _id: { $in: demoted.map((x) => x._id) } }, { $set: { isMain: false } });
  for (const o of demoted) await syncHeadGrant(u.cid, u._id, "branch", o._id, o.head, false);
  Object.assign(b, { ...d, head: d.head || undefined });
  await b.save();

  if (oldName && oldName !== b.name) {
    // cascade the rename to every display copy of the name
    await User.updateMany({ cid: u.cid, $or: [{ branchId: b._id }, { branch: oldName, branchId: { $exists: false } }] }, { $set: { branch: b.name, branchId: b._id } });
    await User.updateMany({ cid: u.cid, bscope: oldName }, { $set: { "bscope.$": b.name } });
    await Company.updateOne({ _id: u.cid }, { $set: { "holidays.$[h].br": b.name } }, { arrayFilters: [{ "h.br": oldName }] });
    dropGrants(); // name-based legacy grants may have changed
  }
  // always re-sync (idempotent): a save also repairs a missing head grant
  await syncHeadGrant(u.cid, u._id, "branch", b._id, b.active ? b.head : null, b.isMain);
  await placeHead(u.cid, b.head, { branch: b });
  await syncCompanyLists(u.cid);
  await audit(u, id ? "update" : "create", "branch", b._id, id ? `${oldName}${oldName !== b.name ? ` -> ${b.name}` : ""}${b.isMain ? " (main)" : ""}${b.active ? "" : " deactivated"}` : `Added branch ${b.name}${b.isMain ? " (main)" : ""}`);
  return b;
}

// ---------------- departments ----------------
async function saveDept(u: SessionUser, d: z.infer<typeof deptZ>, id?: string) {
  await assertPerson(u.cid, d.head, "Department head");
  if (d.branchId && !(await Branch.exists({ _id: d.branchId, cid: u.cid, active: true }))) throw new HttpError(400, "Branch not found");
  const x = id ? await one(Department, id, u.cid, "Department") : new Department({ cid: u.cid });
  await assertUniqueName(Department, { cid: u.cid, branchId: d.branchId }, d.name, x._id, "A department named");
  const oldName: string | undefined = id ? x.name : undefined;
  if (id && !d.active && x.active) {
    const n = await User.countDocuments({ cid: u.cid, deptId: x._id, ...live });
    if (n) throw new HttpError(409, `Move the ${n} employee(s) in ${x.name} before deactivating it`);
    if (await Team.exists({ cid: u.cid, deptId: x._id, active: true })) throw new HttpError(409, `Deactivate or move the teams in ${x.name} first`);
  }
  Object.assign(x, { ...d, head: d.head || undefined });
  await x.save();
  if (oldName && oldName !== x.name) await User.updateMany({ cid: u.cid, deptId: x._id }, { $set: { dept: x.name } });
  await syncHeadGrant(u.cid, u._id, "dept", x._id, x.active ? x.head : null);
  await placeHead(u.cid, x.head, { dept: x, branch: x.branchId ? await Branch.findById(x.branchId).select("name").lean() : null });
  await syncCompanyLists(u.cid);
  await audit(u, id ? "update" : "create", "department", x._id, id ? `${oldName}${oldName !== x.name ? ` -> ${x.name}` : ""}${x.active ? "" : " deactivated"}` : `Added department ${x.name}`);
  return x;
}

// ---------------- teams ----------------
async function saveTeam(u: SessionUser, d: z.infer<typeof teamZ>, id?: string) {
  await assertPerson(u.cid, d.lead, "Team lead");
  if (!(await Department.exists({ _id: d.deptId, cid: u.cid, active: true }))) throw new HttpError(400, "Department not found");
  const t = id ? await one(Team, id, u.cid, "Team") : new Team({ cid: u.cid });
  await assertUniqueName(Team, { cid: u.cid, deptId: d.deptId }, d.name, t._id, "A team named");
  const { members, ...rest } = d;
  if (id && !d.active && t.active && (members?.length || (members === undefined && (await User.exists({ cid: u.cid, teamId: t._id, ...live })))))
    throw new HttpError(409, `Remove the members of ${t.name} before deactivating it`);
  Object.assign(t, { ...rest, lead: d.lead || undefined });
  await t.save();
  if (members) {
    const n = await User.countDocuments({ _id: { $in: members }, cid: u.cid, role: "emp" });
    if (n !== members.length) throw new HttpError(400, "Some team members were not found");
    await User.updateMany({ cid: u.cid, teamId: t._id, _id: { $nin: members } }, { $unset: { teamId: 1 } });
    await User.updateMany({ cid: u.cid, _id: { $in: members } }, { $set: { teamId: t._id } });
    for (const m of members) dropSession(m);
  }
  await syncHeadGrant(u.cid, u._id, "team", t._id, t.active ? t.lead : null);
  await placeHead(u.cid, t.lead, { team: t, dept: await Department.findById(t.deptId).select("name").lean() });
  await audit(u, id ? "update" : "create", "team", t._id, `${id ? "Updated" : "Added"} team ${t.name}${members ? ` (${members.length} members)` : ""}${t.active ? "" : " deactivated"}`);
  return t;
}

// ---------------- roles ----------------
async function saveRole(u: SessionUser, d: z.infer<typeof roleZ>, id?: string) {
  const perms = [...new Set(d.perms)];
  const bad = perms.find((p) => !isPerm(p));
  if (bad) throw new HttpError(400, `Unknown permission: ${bad}`);
  await ensureSystemRoles(u.cid);
  const r = id ? await one(Role, id, u.cid, "Role") : new Role({ cid: u.cid, system: false });
  await assertUniqueName(Role, { cid: u.cid }, d.name, r._id, "A role named");
  if (r.key === LOCKED_ROLE) throw new HttpError(400, "HR Admin always has every permission and can't be changed");
  if (r.system && d.name !== r.name) throw new HttpError(400, "System roles can't be renamed");
  const before = r.perms ? [...r.perms] : [];
  Object.assign(r, { name: d.name, perms, defaultScope: d.defaultScope });
  await r.save();
  dropGrants();
  const added = perms.filter((p) => !before.includes(p)), removed = before.filter((p: string) => !perms.includes(p));
  await audit(u, id ? "update" : "create", "role", r._id, `${r.name}: ${id ? `+[${added.join(", ")}] -[${removed.join(", ")}]` : perms.join(", ")}; scope ${d.defaultScope}`);
  return r;
}

// ---------------- assignments ----------------
const unitModel: Partial<Record<Scope, A>> = { branch: Branch, dept: Department, team: Team };

async function saveAssignment(u: SessionUser, d: z.infer<typeof assignZ>) {
  const [who, role]: A[] = await Promise.all([User.findOne({ _id: d.uid, cid: u.cid, ...live }).select("name").lean(), Role.findOne({ _id: d.roleId, cid: u.cid }).lean()]);
  if (!who) throw new HttpError(400, "Person not found or has left");
  if (!role) throw new HttpError(400, "Role not found");
  const m = unitModel[d.scope];
  if (!m && d.scopeId) throw new HttpError(400, `A ${d.scope} scope has no unit`);
  if (m && d.scopeId && !(await m.exists({ _id: d.scopeId, cid: u.cid, active: true }))) throw new HttpError(400, `That ${d.scope} was not found`);
  if (await UserRole.exists({ cid: u.cid, uid: d.uid, roleId: d.roleId, scope: d.scope, scopeId: d.scopeId })) throw new HttpError(409, `${who.name} already has this role`);
  const row = await UserRole.create({ cid: u.cid, uid: d.uid, roleId: d.roleId, scope: d.scope, scopeId: d.scopeId || undefined, src: "manual", by: u._id });
  dropGrants(d.uid);
  await audit(u, "create", "role assignment", row._id, `${who.name} -> ${role.name} (${d.scope})`);
  return row;
}

// ---------------- dispatch ----------------
export async function saveOrg(u: SessionUser, kind: Kind, data: A, id?: string) {
  if (kind === "branches") return saveBranch(u, data, id);
  if (kind === "departments") return saveDept(u, data, id);
  if (kind === "teams") return saveTeam(u, data, id);
  if (kind === "roles") return saveRole(u, data, id);
  if (id) throw new HttpError(405, "Remove the assignment and add a new one");
  return saveAssignment(u, data);
}

/** Hard delete, only for records nothing points to. Otherwise deactivate. */
export async function removeOrg(u: SessionUser, kind: Kind, id: string) {
  if (kind === "assignments") {
    const row: A = await one(UserRole, id, u.cid, "Assignment");
    if (row.src === "head") throw new HttpError(400, "This role comes from heading a unit. Change the unit's head instead.");
    await row.deleteOne();
    dropGrants(row.uid);
    await audit(u, "delete", "role assignment", id, `Removed role assignment from user ${row.uid}`);
    return;
  }
  if (kind === "roles") {
    const r: A = await one(Role, id, u.cid, "Role");
    if (r.system) throw new HttpError(400, "System roles can't be deleted");
    const n = await UserRole.countDocuments({ cid: u.cid, roleId: r._id });
    if (n) throw new HttpError(409, `${n} person(s) still hold ${r.name}. Remove those assignments first.`);
    await r.deleteOne();
    await audit(u, "delete", "role", id, `Deleted role ${r.name}`);
    return;
  }
  const field = kind === "branches" ? "branchId" : kind === "departments" ? "deptId" : "teamId";
  const model: A = kind === "branches" ? Branch : kind === "departments" ? Department : Team;
  const x: A = await one(model, id, u.cid, "Record");
  if (await User.exists({ cid: u.cid, [field]: x._id })) throw new HttpError(409, `${x.name} still has people (including former employees). Deactivate it instead.`);
  if (kind === "branches" && (await Department.exists({ cid: u.cid, branchId: x._id }))) throw new HttpError(409, `Departments are linked to ${x.name}. Deactivate it instead.`);
  if (kind === "departments" && (await Team.exists({ cid: u.cid, deptId: x._id }))) throw new HttpError(409, `Teams belong to ${x.name}. Deactivate it instead.`);
  if (x.isMain) throw new HttpError(400, "Mark another branch as main before deleting this one");
  await syncHeadGrant(u.cid, u._id, kind === "branches" ? "branch" : kind === "departments" ? "dept" : "team", x._id, null);
  await x.deleteOne();
  await syncCompanyLists(u.cid);
  await audit(u, "delete", { branches: "branch", departments: "department", teams: "team" }[kind], id, `Deleted ${x.name}`);
}
