// Phase 1 migration: branch / department name strings -> Branch and Department records, legacy access flags -> role assignments.
//
//   npm run migrate:org                      dry run (default): prints the report, writes nothing
//   npm run migrate:org -- --apply           performs the migration
//   npm run migrate:org -- --rollback        undoes it (refuses if new data now depends on migrated records; add --force to override)
//   add --company=<id> to limit any mode to one company
//
// Reversible by design: every record it creates carries src "migration", and each user's original branch / dept strings are kept
// in `orgMig` until rollback restores them. Needs MONGODB_URI (read from .env.local or .env by the npm script).
import mongoose from "mongoose";
import { SYSTEM_ROLES } from "../src/lib/permissions.ts";

const args = new Set(process.argv.slice(2));
const mode = args.has("--rollback") ? "rollback" : args.has("--apply") ? "apply" : "dry-run";
const force = args.has("--force");
const only = process.argv.slice(2).find((a) => a.startsWith("--company="))?.split("=")[1];
const write = mode !== "dry-run";

if (!process.env.MONGODB_URI) { console.error("MONGODB_URI is not set"); process.exit(1); }
await mongoose.connect(process.env.MONGODB_URI);
const col = (n) => mongoose.connection.db.collection(n);
const [Companies, Users, Branches, Depts, Teams, Roles, UserRoles] = ["companies", "users", "branches", "departments", "teams", "roles", "userroles"].map(col);
const { ObjectId } = mongoose.Types;
const now = new Date();
const key = (s) => String(s ?? "").trim().toLowerCase();
const clean = (s) => String(s ?? "").trim();

const companies = await Companies.find(only ? { _id: new ObjectId(only) } : {}).toArray();
console.log(`\n== Org migration: ${mode.toUpperCase()} on ${companies.length} compan${companies.length === 1 ? "y" : "ies"} ==`);

for (const co of companies) {
  console.log(`\n--- ${co.name} (${co._id}) ---`);
  if (mode === "rollback") await rollback(co);
  else await migrate(co);
}
await mongoose.disconnect();
if (!write) console.log("\nDry run only. Nothing was written. Re-run with --apply to migrate.");

/** Groups name variants ("Pune", " pune ") under one canonical spelling: the company list's spelling wins, then the most used. */
function canonical(sources) {
  const groups = new Map(); // key -> { names: Map<spelling, count>, preferred }
  for (const [name, weight, preferred] of sources) {
    const n = clean(name); if (!n) continue;
    const g = groups.get(key(n)) ?? { names: new Map(), preferred: null };
    g.names.set(n, (g.names.get(n) ?? 0) + weight);
    if (preferred && !g.preferred) g.preferred = n;
    groups.set(key(n), g);
  }
  const out = new Map(); const merges = [];
  for (const [k, g] of groups) {
    const best = g.preferred ?? [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    out.set(k, best);
    if (g.names.size > 1) merges.push(`${[...g.names.keys()].map((x) => JSON.stringify(x)).join(", ")} -> ${JSON.stringify(best)}`);
  }
  return { names: out, merges };
}

async function migrate(co) {
  const cid = co._id;
  if (co.orgV2) { console.log("Already migrated (orgV2 is set). Skipping."); return; }
  const users = await Users.find({ cid }).project({ name: 1, eid: 1, role: 1, branch: 1, dept: 1, bscope: 1, mscope: 1, fin: 1, exited: 1, branchId: 1, deptId: 1 }).toArray();

  // 1. system roles
  const haveRoles = await Roles.find({ cid }).toArray();
  const roleByKey = new Map(haveRoles.filter((r) => r.key).map((r) => [r.key, r]));
  const missingRoles = SYSTEM_ROLES.filter((r) => !roleByKey.has(r.key));
  for (const r of missingRoles) {
    if (haveRoles.some((x) => key(x.name) === key(r.name) && !x.key)) { console.log(`! A custom role is already named "${r.name}". Rename it, then re-run.`); return; }
    const doc = { _id: new ObjectId(), cid, key: r.key, name: r.name, system: true, perms: r.perms, defaultScope: r.defaultScope, src: "migration", createdAt: now, updatedAt: now };
    if (write) await Roles.insertOne(doc);
    roleByKey.set(r.key, doc);
  }
  console.log(`Roles: ${missingRoles.length} system role(s) to create, ${SYSTEM_ROLES.length - missingRoles.length} already present`);

  // 2. branches
  const branchList = co.branchList ?? [];
  const b = canonical([
    ...(co.branches ?? []).map((n) => [n, 1000, true]),
    ...branchList.map((x) => [x.name, 1000, true]),
    ...users.map((u) => [u.branch, 1, false]),
    ...users.flatMap((u) => (u.bscope ?? []).map((n) => [n, 1, false])),
    ...(co.holidays ?? []).map((h) => [h.br, 1, false]),
  ]);
  const existingB = await Branches.find({ cid }).toArray();
  const branchId = new Map(existingB.map((x) => [key(x.name), x._id]));
  const newBranches = [];
  for (const [k, name] of b.names) {
    if (branchId.has(k)) continue;
    const det = branchList.find((x) => key(x.name) === k) ?? {};
    const doc = { _id: new ObjectId(), cid, name, code: det.code ?? "", state: det.state ?? "", address: det.address ?? "", pincode: det.pincode ?? "", isMain: false, active: true, src: "migration", createdAt: now, updatedAt: now };
    newBranches.push(doc); branchId.set(k, doc._id);
  }
  const hasMain = existingB.some((x) => x.isMain);
  if (!hasMain && existingB.length + newBranches.length === 1) (newBranches[0] ?? {}).isMain = true;
  if (write && newBranches.length) await Branches.insertMany(newBranches);
  console.log(`Branches: ${newBranches.length} to create (${newBranches.map((x) => x.name + (x.isMain ? " [main]" : "")).join(", ") || "none"}), ${existingB.length} already exist`);
  if (!hasMain && !newBranches.some((x) => x.isMain)) console.log("! No main branch. Mark one on Settings -> Organisation after migrating.");
  for (const m of b.merges) console.log(`  merged spellings: ${m}`);

  // 3. departments (company-wide; HR can link them to branches afterwards)
  const d = canonical([...(co.departments ?? []).map((n) => [n, 1000, true]), ...users.map((u) => [u.dept, 1, false])]);
  const existingD = await Depts.find({ cid }).toArray();
  const deptId = new Map(existingD.filter((x) => !x.branchId).map((x) => [key(x.name), x._id]));
  for (const x of existingD) if (!deptId.has(key(x.name))) deptId.set(key(x.name), x._id);
  const newDepts = [];
  for (const [k, name] of d.names) {
    if (deptId.has(k)) continue;
    const doc = { _id: new ObjectId(), cid, name, code: "", branchId: null, active: true, src: "migration", createdAt: now, updatedAt: now };
    newDepts.push(doc); deptId.set(k, doc._id);
  }
  if (write && newDepts.length) await Depts.insertMany(newDepts);
  console.log(`Departments: ${newDepts.length} to create (${newDepts.map((x) => x.name).join(", ") || "none"}), ${existingD.length} already exist`);
  for (const m of d.merges) console.log(`  merged spellings: ${m}`);

  // 4. users -> ids (original strings kept in orgMig for rollback)
  let linked = 0; const noBranch = [], noDept = [];
  for (const u of users) {
    const set = {};
    const bk = key(u.branch), dk = key(u.dept);
    if (bk && !u.branchId) { set.branchId = branchId.get(bk); set.branch = b.names.get(bk); }
    if (dk && !u.deptId) { set.deptId = deptId.get(dk); set.dept = d.names.get(dk); }
    const bs = (u.bscope ?? []).map((n) => b.names.get(key(n)) ?? n);
    if (JSON.stringify(bs) !== JSON.stringify(u.bscope ?? [])) set.bscope = bs;
    if (u.role === "emp" && !u.exited) { if (!bk) noBranch.push(u); if (!dk) noDept.push(u); }
    if (!Object.keys(set).length) continue;
    linked++;
    if (write) await Users.updateOne({ _id: u._id }, { $set: { ...set, orgMig: { branch: u.branch ?? null, dept: u.dept ?? null, bscope: u.bscope ?? null } } });
  }
  console.log(`Users: ${linked} of ${users.length} to link to branch / department records`);
  const who = (l) => l.slice(0, 25).map((u) => `${u.name} (${u.eid || u._id})`).join(", ") + (l.length > 25 ? `, and ${l.length - 25} more` : "");
  if (noBranch.length) console.log(`! ${noBranch.length} active employee(s) have no branch: ${who(noBranch)}`);
  if (noDept.length) console.log(`! ${noDept.length} active employee(s) have no department: ${who(noDept)}`);
  if (!noBranch.length && !noDept.length) console.log("Every active employee matched a branch and a department.");

  // 5. legacy access flags -> role assignments (these stop applying once orgV2 is set)
  const rows = []; const unmatched = [];
  const grant = (u, roleKey, scope, scopeId) => rows.push({ _id: new ObjectId(), cid, uid: u._id, roleId: roleByKey.get(roleKey)._id, scope, ...(scopeId ? { scopeId } : {}), src: "migration", createdAt: now, updatedAt: now });
  for (const u of users) {
    if (u.exited) continue;
    const bs = (u.bscope ?? []).filter(Boolean);
    if (u.role === "hr") for (const n of bs) grant(u, "hr_admin", "branch", branchId.get(key(n)));
    if (u.role === "fin") { if (bs.length) for (const n of bs) grant(u, "finance", "branch", branchId.get(key(n))); else grant(u, "finance", "company"); }
    if (u.role === "emp" && u.fin) grant(u, "finance", "company");
    if (u.mscope === "dept") { const id = deptId.get(key(u.dept)); if (id) grant(u, "dept_manager", "dept", id); else unmatched.push(`${u.name}: department manager with no department`); }
    if (u.mscope === "branch") { const id = branchId.get(key(u.branch)); if (id) grant(u, "branch_manager", "branch", id); else unmatched.push(`${u.name}: branch manager with no branch`); }
  }
  if (write && rows.length) await UserRoles.insertMany(rows);
  const tally = {}; for (const r of rows) { const k = [...roleByKey.entries()].find(([, v]) => String(v._id) === String(r.roleId))[0]; tally[`${k}/${r.scope}`] = (tally[`${k}/${r.scope}`] ?? 0) + 1; }
  console.log(`Role assignments: ${rows.length} to create ${JSON.stringify(tally)}`);
  for (const m of unmatched) console.log(`! ${m} (no access granted; assign a role by hand)`);
  console.log("Note: company-wide HR, MD and employees keep their access automatically; direct reports stay visible to their manager.");

  if (write) await Companies.updateOne({ _id: cid }, { $set: { orgV2: true, orgMigratedAt: now, branches: [...b.names.values()].sort(), departments: [...d.names.values()].sort() } });
  console.log(write ? "Done: orgV2 set." : "Would set orgV2.");
}

async function rollback(co) {
  const cid = co._id;
  if (!co.orgV2) { console.log("Not migrated (orgV2 is not set). Nothing to undo."); return; }
  const migB = (await Branches.find({ cid, src: "migration" }).project({ _id: 1, name: 1 }).toArray());
  const migD = (await Depts.find({ cid, src: "migration" }).project({ _id: 1, name: 1 }).toArray());
  const ids = [...migB, ...migD].map((x) => x._id);
  const teams = await Teams.countDocuments({ cid, deptId: { $in: migD.map((x) => x._id) } });
  const later = await UserRoles.countDocuments({ cid, src: { $ne: "migration" }, scopeId: { $in: ids } });
  const newUnits = await Branches.countDocuments({ cid, src: { $ne: "migration" } }) + await Depts.countDocuments({ cid, src: { $ne: "migration" } });
  console.log(`Would remove ${migB.length} branch(es), ${migD.length} department(s) and ${await UserRoles.countDocuments({ cid, src: "migration" })} role assignment(s) created by the migration.`);
  if ((teams || later || newUnits) && !force) {
    console.log(`! Refusing: since migrating, ${teams} team(s), ${later} role assignment(s) and ${newUnits} branch/department record(s) were added that depend on the new model. Re-run with --force to roll back anyway (those records are left in place but will point at removed units).`);
    return;
  }
  await UserRoles.deleteMany({ cid, src: "migration" });
  const users = await Users.find({ cid, orgMig: { $exists: true } }).project({ orgMig: 1 }).toArray();
  for (const u of users) {
    const o = u.orgMig ?? {};
    await Users.updateOne({ _id: u._id }, { $set: { branch: o.branch ?? "", dept: o.dept ?? "", ...(o.bscope ? { bscope: o.bscope } : {}) }, $unset: { orgMig: 1, branchId: 1, deptId: 1 } });
  }
  await Users.updateMany({ cid, $or: [{ branchId: { $in: ids } }, { deptId: { $in: ids } }] }, { $unset: { branchId: 1, deptId: 1 } });
  await Branches.deleteMany({ cid, src: "migration" });
  await Depts.deleteMany({ cid, src: "migration" });
  const used = new Set((await UserRoles.find({ cid }).project({ roleId: 1 }).toArray()).map((r) => String(r.roleId)));
  const roles = await Roles.find({ cid, src: "migration" }).project({ _id: 1 }).toArray();
  await Roles.deleteMany({ _id: { $in: roles.filter((r) => !used.has(String(r._id))).map((r) => r._id) } });
  await Companies.updateOne({ _id: cid }, { $set: { orgV2: false }, $unset: { orgMigratedAt: 1 } });
  console.log(`Rolled back: ${users.length} user(s) restored, orgV2 cleared.`);
}
