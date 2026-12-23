// Organisation conversion: branch / department name strings -> Branch and Department records, and the old access flags on
// a user -> role assignments. One implementation, used by the app itself (lib/orgauto.ts runs it the first time the
// organisation is opened or changed) and by scripts/migrate-org.mjs (dry run, apply, rollback).
//
// It works on raw collections so the script needs no Mongoose models. Everything it creates carries src "migration", and
// each user's original strings are kept in `orgMig`, so scripts/migrate-org.mjs --rollback can undo it.
import { SYSTEM_ROLES } from "./permissions.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const key = (s: unknown) => String(s ?? "").trim().toLowerCase();
const clean = (s: unknown) => String(s ?? "").trim();

/** Groups name variants ("Pune", " pune ") under one spelling: the company list's spelling wins, then the most used. */
export function canonical(sources: [unknown, number, boolean][]) {
  const groups = new Map<string, { names: Map<string, number>; preferred: string | null }>();
  for (const [name, weight, preferred] of sources) {
    const n = clean(name);
    if (!n) continue;
    const g = groups.get(key(n)) ?? { names: new Map<string, number>(), preferred: null };
    g.names.set(n, (g.names.get(n) ?? 0) + weight);
    if (preferred && !g.preferred) g.preferred = n;
    groups.set(key(n), g);
  }
  const names = new Map<string, string>(), merges: string[] = [];
  for (const [k, g] of groups) {
    const best = g.preferred ?? [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    names.set(k, best);
    if (g.names.size > 1) merges.push(`${[...g.names.keys()].map((x) => JSON.stringify(x)).join(", ")} -> ${JSON.stringify(best)}`);
  }
  return { names, merges };
}

export type MigrateResult = { ok: true; branches: number; departments: number; linked: number; assignments: number } | { ok: false; reason: string };

/** `newId` makes an ObjectId; `session` (optional) puts every write in one transaction. */
export async function migrateOrg(o: { db: A; co: A; write: boolean; newId: () => A; log?: (s: string) => void; session?: A }): Promise<MigrateResult> {
  const { co, write, newId } = o;
  const log = o.log ?? (() => {});
  const opt = o.session ? { session: o.session } : {};
  const [Companies, Users, Branches, Depts, Roles, UserRoles] = ["companies", "users", "branches", "departments", "roles", "userroles"].map((n) => o.db.collection(n));
  const cid = co._id, now = new Date();
  const users: A[] = await Users.find({ cid }, opt).project({ name: 1, eid: 1, role: 1, branch: 1, dept: 1, bscope: 1, mscope: 1, fin: 1, exited: 1, branchId: 1, deptId: 1 }).toArray();

  // 1. system roles
  const haveRoles: A[] = await Roles.find({ cid }, opt).toArray();
  const roleByKey = new Map<string, A>(haveRoles.filter((r) => r.key).map((r) => [r.key, r]));
  const missing = SYSTEM_ROLES.filter((r) => !roleByKey.has(r.key));
  const clash = missing.find((r) => haveRoles.some((x) => key(x.name) === key(r.name) && !x.key));
  if (clash) return { ok: false, reason: `A custom role is already named "${clash.name}". Rename it, then try again.` };
  for (const r of missing) {
    const doc = { _id: newId(), cid, key: r.key, name: r.name, system: true, perms: r.perms, defaultScope: r.defaultScope, src: "migration", createdAt: now, updatedAt: now };
    if (write) await Roles.insertOne(doc, opt);
    roleByKey.set(r.key, doc);
  }
  log(`Roles: ${missing.length} system role(s) to create, ${SYSTEM_ROLES.length - missing.length} already present`);

  // 2. branches
  const branchList: A[] = co.branchList ?? [];
  const b = canonical([
    ...(co.branches ?? []).map((n: string) => [n, 1000, true]),
    ...branchList.map((x) => [x.name, 1000, true]),
    ...users.map((u) => [u.branch, 1, false]),
    ...users.flatMap((u) => (u.bscope ?? []).map((n: string) => [n, 1, false])),
    ...(co.holidays ?? []).map((h: A) => [h.br, 1, false]),
  ] as [unknown, number, boolean][]);
  const existingB: A[] = await Branches.find({ cid }, opt).toArray();
  for (const x of existingB) b.names.set(key(x.name), x.name); // a record that already exists keeps its spelling
  const branchId = new Map<string, A>(existingB.map((x) => [key(x.name), x._id]));
  const newBranches: A[] = [];
  for (const [k, name] of b.names) {
    if (branchId.has(k)) continue;
    const det = branchList.find((x) => key(x.name) === k) ?? {};
    const doc = { _id: newId(), cid, name, code: det.code ?? "", state: det.state ?? "", address: det.address ?? "", pincode: det.pincode ?? "", isMain: false, active: true, src: "migration", createdAt: now, updatedAt: now };
    newBranches.push(doc);
    branchId.set(k, doc._id);
  }
  const hasMain = existingB.some((x) => x.isMain);
  if (!hasMain && !existingB.length && newBranches.length === 1) newBranches[0].isMain = true;
  if (write && newBranches.length) await Branches.insertMany(newBranches, opt);
  log(`Branches: ${newBranches.length} to create (${newBranches.map((x) => x.name + (x.isMain ? " [main]" : "")).join(", ") || "none"}), ${existingB.length} already exist`);
  if (!hasMain && !newBranches.some((x) => x.isMain)) log("! No main branch. Mark one on the Organisation screen.");
  for (const m of b.merges) log(`  merged spellings: ${m}`);

  // 3. departments (company-wide; HR can link them to branches afterwards)
  const d = canonical([...(co.departments ?? []).map((n: string) => [n, 1000, true]), ...users.map((u) => [u.dept, 1, false])] as [unknown, number, boolean][]);
  const existingD: A[] = await Depts.find({ cid }, opt).toArray();
  for (const x of existingD) d.names.set(key(x.name), x.name);
  const deptId = new Map<string, A>(existingD.filter((x) => !x.branchId).map((x) => [key(x.name), x._id]));
  for (const x of existingD) if (!deptId.has(key(x.name))) deptId.set(key(x.name), x._id);
  const newDepts: A[] = [];
  for (const [k, name] of d.names) {
    if (deptId.has(k)) continue;
    const doc = { _id: newId(), cid, name, code: "", branchId: null, active: true, src: "migration", createdAt: now, updatedAt: now };
    newDepts.push(doc);
    deptId.set(k, doc._id);
  }
  if (write && newDepts.length) await Depts.insertMany(newDepts, opt);
  log(`Departments: ${newDepts.length} to create (${newDepts.map((x) => x.name).join(", ") || "none"}), ${existingD.length} already exist`);
  for (const m of d.merges) log(`  merged spellings: ${m}`);

  // 4. users -> ids (original strings kept in orgMig for rollback)
  let linked = 0;
  const noBranch: A[] = [], noDept: A[] = [];
  for (const u of users) {
    const set: A = {};
    const bk = key(u.branch), dk = key(u.dept);
    if (bk && !u.branchId) { set.branchId = branchId.get(bk); set.branch = b.names.get(bk); }
    if (dk && !u.deptId) { set.deptId = deptId.get(dk); set.dept = d.names.get(dk); }
    const bs = (u.bscope ?? []).map((n: string) => b.names.get(key(n)) ?? n);
    if (JSON.stringify(bs) !== JSON.stringify(u.bscope ?? [])) set.bscope = bs;
    if (u.role === "emp" && !u.exited) { if (!bk) noBranch.push(u); if (!dk) noDept.push(u); }
    if (!Object.keys(set).length) continue;
    linked++;
    if (write) await Users.updateOne({ _id: u._id }, { $set: { ...set, orgMig: { branch: u.branch ?? null, dept: u.dept ?? null, bscope: u.bscope ?? null } } }, opt);
  }
  log(`Users: ${linked} of ${users.length} to link to branch / department records`);
  const who = (l: A[]) => l.slice(0, 25).map((u) => `${u.name} (${u.eid || u._id})`).join(", ") + (l.length > 25 ? `, and ${l.length - 25} more` : "");
  if (noBranch.length) log(`! ${noBranch.length} active employee(s) have no branch: ${who(noBranch)}`);
  if (noDept.length) log(`! ${noDept.length} active employee(s) have no department: ${who(noDept)}`);
  if (!noBranch.length && !noDept.length) log("Every active employee matched a branch and a department.");

  // 5. old access flags -> role assignments (the flags stop applying once orgV2 is set)
  const rows: A[] = [], unmatched: string[] = [];
  const held = new Set((await UserRoles.find({ cid }, opt).toArray()).map((r: A) => `${r.uid}|${r.roleId}|${r.scope}|${r.scopeId ?? ""}`));
  const grant = (u: A, roleKey: string, scope: string, scopeId?: A) => {
    const roleId = roleByKey.get(roleKey)._id;
    const k = `${u._id}|${roleId}|${scope}|${scopeId ?? ""}`;
    if (held.has(k)) return; // already given on the Organisation screen
    held.add(k);
    rows.push({ _id: newId(), cid, uid: u._id, roleId, scope, ...(scopeId ? { scopeId } : {}), src: "migration", createdAt: now, updatedAt: now });
  };
  for (const u of users) {
    if (u.exited) continue;
    const bs = (u.bscope ?? []).filter(Boolean);
    if (u.role === "hr") for (const n of bs) grant(u, "hr_admin", "branch", branchId.get(key(n)));
    if (u.role === "fin") { if (bs.length) for (const n of bs) grant(u, "finance", "branch", branchId.get(key(n))); else grant(u, "finance", "company"); }
    if (u.role === "emp" && u.fin) grant(u, "finance", "company");
    if (u.mscope === "dept") { const id = deptId.get(key(u.dept)); if (id) grant(u, "dept_manager", "dept", id); else unmatched.push(`${u.name}: department manager with no department`); }
    if (u.mscope === "branch") { const id = branchId.get(key(u.branch)); if (id) grant(u, "branch_manager", "branch", id); else unmatched.push(`${u.name}: branch manager with no branch`); }
  }
  if (write && rows.length) await UserRoles.insertMany(rows, opt);
  const tally: Record<string, number> = {};
  for (const r of rows) {
    const k = `${[...roleByKey.entries()].find(([, v]) => String(v._id) === String(r.roleId))![0]}/${r.scope}`;
    tally[k] = (tally[k] ?? 0) + 1;
  }
  log(`Role assignments: ${rows.length} to create ${JSON.stringify(tally)}`);
  for (const m of unmatched) log(`! ${m} (no access granted; assign a role by hand)`);
  log("Note: company-wide HR, MD and employees keep their access automatically; direct reports stay visible to their manager.");

  if (write) await Companies.updateOne({ _id: cid }, { $set: { orgV2: true, orgMigratedAt: now, branches: [...b.names.values()].sort(), departments: [...d.names.values()].sort() } }, opt);
  log(write ? "Done: orgV2 set." : "Would set orgV2.");
  return { ok: true, branches: newBranches.length, departments: newDepts.length, linked, assignments: rows.length };
}
