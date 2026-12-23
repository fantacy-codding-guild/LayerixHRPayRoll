// Phase 1 migration: branch / department name strings -> Branch and Department records, legacy access flags -> role assignments.
//
//   npm run migrate:org                      dry run (default): prints the report, writes nothing
//   npm run migrate:org -- --apply           performs the migration
//   npm run migrate:org -- --rollback        undoes it (refuses if new data now depends on migrated records; add --force to override)
//   add --company=<id> to limit any mode to one company
//
// The app converts itself the first time HR opens the organisation (src/lib/orgauto.ts); this script is for checking first
// (dry run) and for undoing it. The conversion itself lives in src/lib/orgmigrate.ts.
// Reversible by design: every record it creates carries src "migration", and each user's original branch / dept strings are kept
// in `orgMig` until rollback restores them. Needs MONGODB_URI (read from .env.local or .env by the npm script).
import mongoose from "mongoose";
import { migrateOrg } from "../src/lib/orgmigrate.ts";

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

const companies = await Companies.find(only ? { _id: new ObjectId(only) } : {}).toArray();
console.log(`\n== Org migration: ${mode.toUpperCase()} on ${companies.length} compan${companies.length === 1 ? "y" : "ies"} ==`);

for (const co of companies) {
  console.log(`\n--- ${co.name} (${co._id}) ---`);
  if (mode === "rollback") await rollback(co);
  else await migrate(co);
}
await mongoose.disconnect();
if (!write) console.log("\nDry run only. Nothing was written. Re-run with --apply to migrate.");

async function migrate(co) {
  if (co.orgV2) { console.log("Already migrated (orgV2 is set). Skipping."); return; }
  const r = await migrateOrg({ db: mongoose.connection.db, co, write, newId: () => new ObjectId(), log: (x) => console.log(x) });
  if (!r.ok) console.log(`! ${r.reason}`);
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
