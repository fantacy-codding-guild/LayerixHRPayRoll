// Turns "who is this person?" (lib/positionkinds.ts) into access: a manager becomes the head of their unit, HR / Finance /
// the owner get a role assignment. Everything goes through saveOrg, so the Organisation screen, the employee form and the
// Excel import can't disagree. The permission rules themselves stay in lib/permissions.ts.
import { Branch, Department, Role, Team, User, UserRole } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { dropGrants, ensureSystemRoles, roleHolders } from "./org";
import { saveOrg } from "./orgservice";
import { positionInfo, same, type Position, type PositionKind } from "./positionkinds";
import { hasCompanyWide, SCOPE_LABEL, type Actor, type Scope } from "./permissions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const s = (v: unknown) => (v ? String(v) : "");
const NONE: Position = { kind: "employee", branchIds: [], deptId: null, teamId: null };

export type CurrentPosition = Position & { also: string[]; heads: string[] };

/** What this person is today, from the units they head and the roles they hold. `also` lists anything beyond the main one, `heads` the branches they head. */
export const positionOf = async (cid: unknown, p: A): Promise<CurrentPosition> => (await positionReader(cid, p._id))(p);

/** The same for many people: reads the units and role assignments once. Leave `uid` out for the whole company. */
export async function positionReader(cid: unknown, uid?: unknown) {
  const [roles, allRows, branches, depts, teams]: A[][] = await Promise.all([
    Role.find({ cid }).select("key name").lean(),
    UserRole.find({ cid, ...(uid ? { uid } : {}) }).lean(),
    Branch.find({ cid, active: true }).select("name head").lean(),
    Department.find({ cid, active: true }).select("name head").lean(),
    Team.find({ cid, active: true }).select("name lead").lean(),
  ]);
  const roleOf = new Map(roles.map((r) => [s(r._id), r]));
  const nameOf = new Map([...branches, ...depts, ...teams].map((x) => [s(x._id), x.name as string]));
  const byUid = new Map<string, A[]>();
  for (const r of allRows) (byUid.get(s(r.uid)) ?? byUid.set(s(r.uid), []).get(s(r.uid))!).push(r);
  return (p: A): CurrentPosition => {
    const rows = byUid.get(s(p._id)) ?? [];
    const units = (key: string, scope: Scope) => rows.filter((r) => roleOf.get(s(r.roleId))?.key === key && r.scope === scope).map((r) => s(r.scopeId)).filter(Boolean);
    const company = (key: string) => rows.some((r) => roleOf.get(s(r.roleId))?.key === key && r.scope === "company");
    const uniq = (l: string[]) => [...new Set(l)];
    const names = (ids: string[]) => ids.map((i) => nameOf.get(i) ?? "?").join(", ");

    const found: { pos: Position; label: string }[] = [];
    const add = (kind: PositionKind, o: Partial<Position> = {}, unit = "") => found.push({ pos: { ...NONE, kind, ...o }, label: positionInfo(kind).label + (unit ? ` of ${unit}` : "") });
    if ((p.role === "hr" && !(p.bscope ?? []).length) || company("hr_admin")) add("hr");
    if (p.role === "md" || company("md")) add("md");
    if (p.role === "fin" || company("finance") || units("finance", "branch").length) add("finance");
    const hrB = uniq(units("hr_admin", "branch"));
    if (hrB.length) add("branch_hr", { branchIds: hrB }, names(hrB));
    const mgB = uniq([...branches.filter((b) => s(b.head) === s(p._id)).map((b) => s(b._id)), ...units("branch_manager", "branch")]);
    if (mgB.length) add("branch_manager", { branchIds: mgB }, names(mgB));
    for (const id of uniq([...depts.filter((d) => s(d.head) === s(p._id)).map((d) => s(d._id)), ...units("dept_manager", "dept")])) add("dept_manager", { deptId: id }, names([id]));
    for (const id of uniq([...teams.filter((t) => s(t.lead) === s(p._id)).map((t) => s(t._id)), ...units("team_lead", "team")])) add("team_lead", { teamId: id }, names([id]));
    // anything not described above: custom roles, and system roles given by hand at an unusual scope
    const covered = (r: A) => {
      const k = roleOf.get(s(r.roleId))?.key;
      if (r.src === "head" || r.scope === "self") return true;
      if (r.scope === "company") return ["hr_admin", "md", "finance"].includes(k);
      return !!r.scopeId && (r.scope === "branch" ? ["hr_admin", "finance", "branch_manager"].includes(k) : r.scope === "dept" ? k === "dept_manager" : k === "team_lead");
    };
    const custom = rows.filter((r) => roleOf.has(s(r.roleId)) && !covered(r))
      .map((r) => `${roleOf.get(s(r.roleId)).name} (${r.scopeId ? nameOf.get(s(r.scopeId)) ?? "?" : SCOPE_LABEL[r.scope as Scope].toLowerCase()})`);
    return { ...(found[0]?.pos ?? NONE), also: [...found.slice(1).map((f) => f.label), ...custom], heads: mgB };
  };
}

/** Refuses to leave the company without a company-wide HR who can sign in. Only matters when `uid` is one of them. */
export async function assertHrRemains(cid: unknown, uid: unknown) {
  const wide = (await roleHolders(cid, "hr_admin")).filter((h) => h.actor.grants.some((g) => g.role === "hr_admin" && g.scope === "company"));
  if (wide.some((h) => h.id === s(uid)) && !wide.some((h) => h.id !== s(uid)))
    throw new HttpError(409, "This is the only company HR who can sign in. Give someone else the Company HR role first.");
}

/** Company-wide role managers only: a branch HR adds people but can't hand out access. */
export function assertMaySetPosition(actor: Actor) {
  if (!hasCompanyWide(actor, "role.manage")) throw new HttpError(403, "Only company HR can choose what someone manages or sees. Add them as an employee, and ask company HR for the rest.");
}

/** The units a position names must exist and be active. Returns the team's department, so a team lead can be placed in it. */
export async function checkPosition(cid: unknown, pos: Position) {
  const { unit, label } = positionInfo(pos.kind);
  if (unit === "branches") {
    const ids = [...new Set(pos.branchIds)];
    if (!ids.length) throw new HttpError(400, `Choose the branch for the ${label.toLowerCase()}`);
    if ((await Branch.countDocuments({ _id: { $in: ids }, cid, active: true })) !== ids.length) throw new HttpError(400, "Branch not found");
  }
  if (unit === "dept" && !(pos.deptId && (await Department.exists({ _id: pos.deptId, cid, active: true })))) throw new HttpError(400, "Choose the department this person manages");
  if (unit === "team" && !(pos.teamId && (await Team.exists({ _id: pos.teamId, cid, active: true })))) throw new HttpError(400, "Choose the team this person leads");
}

async function setHead(u: SessionUser, kind: "branches" | "departments" | "teams", id: string, uid: unknown) {
  const model: A = kind === "branches" ? Branch : kind === "departments" ? Department : Team;
  const x: A = await model.findOne({ _id: id, cid: u.cid }).lean();
  if (!x) return;
  const head = uid ? String(uid) : null;
  const base = { name: x.name, active: x.active !== false };
  await saveOrg(u, kind, kind === "branches" ? { ...base, code: x.code ?? "", state: x.state ?? "", address: x.address ?? "", pincode: x.pincode ?? "", isMain: !!x.isMain, head }
    : kind === "departments" ? { ...base, code: x.code ?? "", branchId: x.branchId ? String(x.branchId) : null, head }
    : { ...base, deptId: String(x.deptId), lead: head }, id);
}

async function roleId(cid: unknown, key: string) {
  await ensureSystemRoles(cid);
  const r: A = await Role.findOne({ cid, key }).select("_id").lean();
  if (!r) throw new HttpError(409, "A role with this name was replaced by a custom one. Check the Roles tab on the Organisation screen.");
  return r._id;
}
async function grant(u: SessionUser, uid: unknown, key: string, scope: Scope, scopeId: string | null = null) {
  const q = { cid: u.cid, uid, roleId: await roleId(u.cid, key), scope, scopeId };
  if (!(await UserRole.exists(q))) await UserRole.create({ ...q, scopeId: scopeId || undefined, src: "position", by: u._id });
}
/** `units`: only the role on these teams / departments / branches. */
async function revoke(cid: unknown, uid: unknown, key: string, scopes: Scope[], units?: string[]) {
  await UserRole.deleteMany({ cid, uid, roleId: await roleId(cid, key), scope: { $in: scopes }, src: { $ne: "head" }, ...(units ? { scopeId: { $in: units } } : {}) });
}

/** Takes away what `old` gave, except units that `next` keeps. */
async function remove(u: SessionUser, uid: unknown, old: Position, next: Position) {
  const cid = u.cid;
  if (old.kind === "hr" && next.kind !== "hr") await revoke(cid, uid, "hr_admin", ["company"]);
  if (old.kind === "md" && next.kind !== "md") await revoke(cid, uid, "md", ["company"]);
  if (old.kind === "finance" && next.kind !== "finance") await revoke(cid, uid, "finance", ["company", "branch"]);
  if (old.kind === "branch_hr") await revoke(cid, uid, "hr_admin", ["branch"], old.branchIds.filter((id) => !(next.kind === "branch_hr" && next.branchIds.includes(id))));
  const mine = (id: string, field: string, model: A) => model.exists({ _id: id, cid, [field]: uid });
  // "Branch manager of X and Y" means exactly X and Y, also for someone whose main position was another one
  if (old.kind === "branch_manager" || next.kind === "branch_manager") {
    const headed = (await Branch.find({ cid, head: uid }).select("_id").lean()).map((b: A) => String(b._id));
    const had = old.kind === "branch_manager" ? old.branchIds : [];
    const drop = [...new Set([...headed, ...had])].filter((id) => !(next.kind === "branch_manager" && next.branchIds.includes(id)));
    for (const id of drop) if (await mine(id, "head", Branch)) await setHead(u, "branches", id, null);
    await revoke(cid, uid, "branch_manager", ["branch"], drop);
  }
  if (old.kind === "dept_manager" && old.deptId && !(next.kind === "dept_manager" && next.deptId === old.deptId)) {
    if (await mine(old.deptId, "head", Department)) await setHead(u, "departments", old.deptId, null);
    await revoke(cid, uid, "dept_manager", ["dept"], [old.deptId]);
  }
  if (old.kind === "team_lead" && old.teamId && !(next.kind === "team_lead" && next.teamId === old.teamId)) {
    if (await mine(old.teamId, "lead", Team)) await setHead(u, "teams", old.teamId, null);
    await revoke(cid, uid, "team_lead", ["team"], [old.teamId]);
  }
}

async function give(u: SessionUser, uid: unknown, pos: Position) {
  if (pos.kind === "team_lead") await setHead(u, "teams", pos.teamId!, uid);
  if (pos.kind === "dept_manager") await setHead(u, "departments", pos.deptId!, uid);
  if (pos.kind === "branch_manager") for (const id of new Set(pos.branchIds)) await setHead(u, "branches", id, uid);
  if (pos.kind === "branch_hr") {
    for (const id of new Set(pos.branchIds)) await grant(u, uid, "hr_admin", "branch", id);
    const home: A = await Branch.findById(pos.branchIds[0]).select("name").lean();
    await User.updateOne({ _id: uid, cid: u.cid, branchId: { $exists: false } }, { $set: { branchId: home._id, branch: home.name } }); // no branch yet: the one they look after
  }
  if (pos.kind === "hr") await grant(u, uid, "hr_admin", "company");
  if (pos.kind === "finance") await grant(u, uid, "finance", "company");
  if (pos.kind === "md") await grant(u, uid, "md", "company");
}

/**
 * Makes `person` (an employee record) what `pos` says. Only the person's main position is replaced: extra roles given on
 * the Organisation screen stay (they are shown as "also"). Old access is taken away before the new is given, so an
 * interrupted save leaves too little access, never too much. `was` = what they were before, when the caller already
 * changed the account (turning an HR login into an employee).
 */
export async function setPosition(u: SessionUser, actor: Actor, person: A, pos: Position, was?: Position) {
  const old = was ?? (await positionOf(u.cid, person));
  if (!was && same(old, pos)) return false;
  assertMaySetPosition(actor);
  if (String(person._id) === String(u._id)) throw new HttpError(403, "Someone else in HR must change your own role");
  await checkPosition(u.cid, pos);
  if (old.kind === "hr" && pos.kind !== "hr") await assertHrRemains(u.cid, person._id);
  await remove(u, person._id, old, pos);
  await give(u, person._id, pos);
  dropGrants(person._id);
  await audit(u, "position", "employee", person._id, `${person.name}: ${positionInfo(old.kind).label} -> ${positionInfo(pos.kind).label}`);
  return true;
}

/**
 * After a login-only account changed type: takes away every HR, owner and Finance role it held, except the one it has now.
 * (HR and the owner get theirs from the account type; a Finance account needs a role assignment.)
 */
export async function syncAccountRole(u: SessionUser, person: A) {
  for (const [type, key] of [["hr", "hr_admin"], ["md", "md"], ["fin", "finance"]]) if (person.role !== type) await revoke(u.cid, person._id, key, ["company", "branch"]);
  if (person.role === "fin") await grant(u, person._id, "finance", "company");
  dropGrants(person._id);
}
