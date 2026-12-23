// End-to-end check of the Phase 1 acceptance criteria against a running app and a THROWAWAY database.
//
//   1. start the app on the test database:   MONGODB_URI=<uri ending in /payroll_e2e> npx next dev -p 3100
//   2. run:                                  npm run e2e:org            (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e". It seeds its own company, signs sessions with JWT_SECRET,
// and drops the test database at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { execFileSync } from "node:child_process";

const BASE = process.env.E2E_BASE ?? "http://localhost:3100";
const URI = process.env.E2E_MONGODB_URI ?? (process.env.MONGODB_URI ?? "").replace(/\/([^/?]+)(\?|$)/, "/$1_e2e$2");
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0];
if (!dbName.endsWith("_e2e")) { console.error(`Refusing: test database must end in _e2e (got "${dbName}")`); process.exit(1); }
const keep = process.argv.includes("--keep");

await mongoose.connect(URI);
const db = mongoose.connection.db;
await db.dropDatabase();
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;

// ---------------- seed: legacy-shaped data, as before Phase 1 ----------------
const cid = new ObjectId();
await C("companies").insertOne({ _id: cid, name: "E2E Test Co", branches: ["Pune", "Bengaluru"], departments: ["Sales", "Ops"], mail: { invite: false, published: false, approvals: false }, holidays: [{ d: "2026-01-26", n: "Republic Day", br: "Pune" }] });
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.slice(0, 6).toUpperCase(), ...o });
const P = {
  hr: mk("HR Admin", { role: "hr" }),
  branchHr: mk("Pune HR", { role: "hr", bscope: ["Pune"] }),
  puneSales: mk("Asha Pune", { branch: "Pune", dept: "Sales" }),
  puneOps: mk("Ravi Pune", { branch: "Pune", dept: "Ops" }),
  blr: mk("Kiran Blr", { branch: "Bengaluru", dept: "Sales" }),
  blrLower: mk("Meena Blr", { branch: " bengaluru", dept: "sales" }), // spelling variant the migration must merge
  puneMgr: mk("Pune Manager", { branch: "Pune", dept: "Sales", mscope: "branch" }),
  supervisor: mk("Area Supervisor", { branch: "Bengaluru", dept: "Ops" }),
};
await C("users").insertMany(Object.values(P));

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
// a fresh token per call sidesteps the app's 20-second session cache, so data changes are seen at once
const token = (u) => new SignJWT({ tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { cookie: `sid=${await token(u)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
const names = (r) => (r.j.items ?? []).map((e) => e.name).sort();

let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const migrate = (...a) => execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts/migrate-org.mjs", ...a], { env: { ...process.env, MONGODB_URI: URI }, encoding: "utf8" });

try {
  console.log("\n[1] Before migration: legacy access is unchanged");
  let r = await call(P.hr, "GET", "/api/employees?limit=200");
  check("company HR lists every employee", r.status === 200 && r.j.total === 6, `status ${r.status} total ${r.j.total}`);
  r = await call(P.branchHr, "GET", "/api/employees?limit=200");
  check("branch HR (bscope Pune) lists only Pune employees", JSON.stringify(names(r)) === JSON.stringify(["Asha Pune", "Pune Manager", "Ravi Pune"]), JSON.stringify(names(r)));
  r = await call(P.branchHr, "GET", `/api/employees/${P.blr._id}`);
  check("branch HR gets 404 on a Bengaluru employee by id", r.status === 404, `status ${r.status}`);
  r = await call(P.puneMgr, "GET", "/api/org");
  check("an mscope manager cannot open the Organisation API", r.status === 403, `status ${r.status}`);

  console.log("\n[2] Migration: dry run, apply, rollback, apply");
  let out = migrate();
  check("dry run merges the ' bengaluru' spelling", /merged spellings: .*bengaluru.*-> "Bengaluru"/.test(out), out.split("\n").filter((l) => l.includes("merged")).join(" | "));
  check("dry run writes nothing", (await C("branches").countDocuments()) === 0);
  out = migrate("--apply");
  const br = await C("branches").find({ cid }).toArray();
  check("apply creates exactly Pune and Bengaluru", br.map((b) => b.name).sort().join() === "Bengaluru,Pune", br.map((b) => b.name).join());
  const meena = await C("users").findOne({ _id: P.blrLower._id });
  check("variant spelling user is linked and normalised", meena.branch === "Bengaluru" && !!meena.branchId && meena.dept === "Sales", JSON.stringify({ b: meena.branch, d: meena.dept }));
  check("mscope branch manager became a branch_manager assignment", (await C("userroles").countDocuments({ uid: P.puneMgr._id, scope: "branch", src: "migration" })) === 1);
  out = migrate("--rollback");
  const meena2 = await C("users").findOne({ _id: P.blrLower._id });
  check("rollback restores original strings and removes ids", meena2.branch === " bengaluru" && !meena2.branchId && (await C("branches").countDocuments()) === 0, JSON.stringify({ b: meena2.branch }));
  check("rollback clears orgV2", !(await C("companies").findOne({ _id: cid })).orgV2);
  migrate("--apply");
  check("re-apply sets orgV2", !!(await C("companies").findOne({ _id: cid })).orgV2);
  const pune = br.length ? (await C("branches").findOne({ cid, name: "Pune" })) : null;
  const blr = await C("branches").findOne({ cid, name: "Bengaluru" });

  console.log("\n[3] After migration: same visibility, now by id");
  r = await call(P.branchHr, "GET", "/api/employees?limit=200");
  check("branch HR still sees only Pune (via migrated assignment)", JSON.stringify(names(r)) === JSON.stringify(["Asha Pune", "Pune Manager", "Ravi Pune"]), JSON.stringify(names(r)));
  r = await call(P.puneMgr, "GET", "/api/employees?limit=200");
  check("migrated branch manager sees only Pune", r.status === 200 && names(r).every((x) => x.includes("Pune")) && names(r).length === 3, `${r.status} ${JSON.stringify(names(r))}`);
  r = await call(P.puneMgr, "GET", `/api/employees/${P.blr._id}`);
  check("branch manager cannot read a Bengaluru employee by calling the API", r.status === 404, `status ${r.status}`);
  r = await call(P.puneMgr, "GET", `/api/employees/${P.puneSales._id}`);
  check("branch manager without salary.view gets no pay / bank fields", r.status === 200 && !("basic" in r.j) && !("acc" in r.j), `status ${r.status} keys ${Object.keys(r.j).join(",")}`);

  console.log("\n[4] Organisation API");
  r = await call(P.hr, "PUT", `/api/org/branches/${pune._id}`, { name: "Pune", state: "Maharashtra", isMain: true, head: String(P.puneMgr._id), active: true });
  check("HR marks Pune as main and sets its head", r.status === 200, JSON.stringify(r.j));
  r = await call(P.hr, "PUT", `/api/org/branches/${blr._id}`, { name: "Bengaluru", state: "Karnataka", isMain: true, active: true });
  const mains = await C("branches").find({ cid, isMain: true }).toArray();
  check("only one main branch at a time", r.status === 200 && mains.length === 1 && mains[0].name === "Bengaluru", mains.map((b) => b.name).join());
  const headRow = await C("userroles").findOne({ uid: P.puneMgr._id, src: "head", scopeId: pune._id });
  check("demoted main branch head drops to branch scope", headRow?.scope === "branch", JSON.stringify(headRow?.scope));
  r = await call(P.hr, "PUT", `/api/org/branches/${blr._id}`, { name: "Bengaluru", state: "Karnataka", isMain: false, active: false });
  check("main branch can't be un-marked or deactivated directly", r.status === 400, `status ${r.status} ${r.j.error}`);
  r = await call(P.hr, "POST", "/api/org/branches", { name: "Empty Main", state: "Maharashtra", isMain: true });
  const emptyMain = r.j.id;
  r = await call(P.hr, "PUT", `/api/org/branches/${emptyMain}`, { name: "Empty Main", state: "Maharashtra", isMain: false, active: false });
  check("even an empty main branch can't be un-marked (company would have no main)", r.status === 400, `status ${r.status} ${r.j.error}`);
  await call(P.hr, "PUT", `/api/org/branches/${blr._id}`, { name: "Bengaluru", state: "Karnataka", isMain: true, active: true });
  r = await call(P.hr, "DELETE", `/api/org/branches/${emptyMain}`);
  check("after moving main back, the empty branch can be deleted", r.status === 200, `status ${r.status} ${r.j.error}`);
  r = await call(P.hr, "PUT", `/api/org/branches/${pune._id}`, { name: "Pune", state: "Maharashtra", isMain: false, active: false });
  check("branch with employees can't be deactivated", r.status === 409, `status ${r.status} ${r.j.error}`);
  r = await call(P.hr, "POST", "/api/org/branches", { name: "Pune", state: "Maharashtra" });
  check("duplicate branch name is refused", r.status === 409, `status ${r.status}`);
  r = await call(P.hr, "POST", "/api/org/branches", { name: "  pune ", state: "Maharashtra" });
  check("duplicate name differing only in case / spaces is refused", r.status === 409, `status ${r.status}`);
  r = await call(P.hr, "POST", "/api/org/branches", { name: "No State Branch" });
  check("a branch without a state is refused (professional tax needs it)", r.status === 400 && /State is required/.test(r.j.error), `status ${r.status} ${r.j.error}`);

  r = await call(P.hr, "PUT", `/api/org/branches/${pune._id}`, { name: "Pune HQ", state: "Maharashtra", isMain: false, head: String(P.puneMgr._id), active: true });
  const asha = await C("users").findOne({ _id: P.puneSales._id });
  const hrRow = await C("users").findOne({ _id: P.branchHr._id });
  const co = await C("companies").findOne({ _id: cid });
  check("renaming a branch updates employees' display name", r.status === 200 && asha.branch === "Pune HQ" && String(asha.branchId) === String(pune._id), asha.branch);
  check("rename cascades to branch-HR scope list and holidays", hrRow.bscope?.[0] === "Pune HQ" && co.holidays[0].br === "Pune HQ" && co.branches.includes("Pune HQ"), JSON.stringify({ bscope: hrRow.bscope, hol: co.holidays[0].br }));
  r = await call(P.puneMgr, "GET", "/api/employees?limit=200");
  check("rename orphans nobody: branch manager still sees all 3", names(r).length === 3, JSON.stringify(names(r)));

  r = await call(P.hr, "POST", "/api/org/departments", { name: "Field", branchId: String(blr._id) });
  check("HR creates a department linked to a branch", r.status === 200, JSON.stringify(r.j));
  const field = r.j.id;
  r = await call(P.hr, "POST", "/api/org/teams", { name: "Alpha", deptId: field, lead: String(P.blr._id), members: [String(P.blrLower._id)] });
  check("HR creates a team with a lead and a member", r.status === 200 && String((await C("users").findOne({ _id: P.blrLower._id })).teamId) === r.j.id, JSON.stringify(r.j));
  r = await call(P.blr, "GET", `/api/employees/${P.blrLower._id}`);
  check("team lead can read their team member", r.status === 200, `status ${r.status}`);
  r = await call(P.blr, "GET", `/api/employees/${P.puneOps._id}`);
  check("team lead cannot read someone outside the team", r.status === 404, `status ${r.status}`);
  r = await call(P.hr, "POST", `/api/employees/${P.blr._id}/status`, { action: "left" });
  check("a team lead can't be marked as left until replaced", r.status === 409, `status ${r.status} ${r.j.error}`);

  console.log("\n[5] Custom role: Area Supervisor (acceptance criterion)");
  r = await call(P.hr, "POST", "/api/org/roles", { name: "Area Supervisor", perms: ["employee.view", "employee.edit", "attendance.view"], defaultScope: "branch" });
  check("HR creates the custom role", r.status === 200, JSON.stringify(r.j));
  const roleId = r.j.id;
  r = await call(P.hr, "POST", "/api/org/assignments", { uid: String(P.supervisor._id), roleId, scope: "branch", scopeId: String(pune._id) });
  check("HR assigns it, scoped to Pune HQ", r.status === 200, JSON.stringify(r.j));
  r = await call(P.supervisor, "GET", "/api/employees?limit=200");
  // every grant also covers the holder's own record (editing it is blocked separately, see [6])
  check("the supervisor sees only Pune HQ employees (plus their own record)", JSON.stringify(names(r)) === JSON.stringify(["Area Supervisor", "Asha Pune", "Pune Manager", "Ravi Pune"]), JSON.stringify(names(r)));
  r = await call(P.supervisor, "GET", `/api/employees/${P.blr._id}`);
  check("the supervisor gets 404 on a Bengaluru employee", r.status === 404, `status ${r.status}`);
  r = await call(P.hr, "DELETE", `/api/org/roles/${roleId}`);
  check("a role still held by someone can't be deleted", r.status === 409, `status ${r.status}`);
  r = await call(P.hr, "PUT", `/api/org/roles/${(await C("roles").findOne({ cid, key: "hr_admin" }))._id}`, { name: "HR Admin", perms: [], defaultScope: "company" });
  check("HR Admin role can't be stripped", r.status === 400, `status ${r.status}`);

  console.log("\n[6] Security fixes");
  const base = { email: "new@e2e.test", eid: "NEW1", doj: "2026-01-01", branch: "Bengaluru", dept: "Sales" };
  r = await call(P.supervisor, "POST", "/api/employees", { ...base, name: "Sneaky Hire", mgr: String(P.supervisor._id) });
  check("scoped editor can't create a Bengaluru employee by naming themselves manager", r.status === 404, `status ${r.status} ${r.j.error ?? ""}`);
  r = await call(P.supervisor, "POST", "/api/employees", { ...base, name: "Cross Mgr", branch: "Pune HQ", mgr: String(P.blr._id) });
  check("scoped editor can't pick a manager outside their scope", r.status === 403, `status ${r.status} ${r.j.error ?? ""}`);
  const ravi = await C("users").findOne({ _id: P.puneOps._id });
  r = await call(P.supervisor, "PUT", `/api/employees/${ravi._id}`, { name: ravi.name, email: ravi.email, eid: ravi.eid, doj: "2025-01-01", branch: "Pune HQ", dept: "Ops", fin: true, mscope: "branch", seeSal: true });
  const ravi2 = await C("users").findOne({ _id: P.puneOps._id });
  check("scoped editor's edit can't set fin / mscope / seeSal", r.status === 200 && !ravi2.fin && !ravi2.mscope && !ravi2.seeSal, `status ${r.status} ${r.j.error ?? ""} fin=${ravi2.fin} mscope=${ravi2.mscope}`);
  r = await call(P.supervisor, "PUT", `/api/employees/${ravi._id}`, { name: ravi.name, email: ravi.email, eid: ravi.eid, doj: "2025-01-01", branch: "Bengaluru", dept: "Ops" });
  check("scoped editor can't move someone out of their branch", r.status === 404, `status ${r.status}`);
  const sup = await C("users").findOne({ _id: P.supervisor._id });
  r = await call(P.supervisor, "PUT", `/api/employees/${sup._id}`, { name: sup.name, email: sup.email, eid: sup.eid, doj: "2025-01-01", branch: "Bengaluru", dept: "Ops" });
  check("scoped editor can't edit their own record", r.status === 404 || r.status === 403, `status ${r.status}`);

  console.log("\n[7] Employee import creates missing branches and departments");
  const imp = (u, rows, dryRun) => call(u, "POST", "/api/employees/import", { dryRun, mode: "update", rows: rows.map((x, i) => ({ _row: i + 2, ...x })) });
  // (a) a company still on the old name lists: the import converts it to Branch / Department records by itself
  const cid2 = new ObjectId();
  await C("companies").insertOne({ _id: cid2, name: "E2E Import Co", state: "Karnataka", branches: [], departments: [], mail: { invite: false, published: false, approvals: false } });
  const hr2 = { _id: new ObjectId(), cid: cid2, email: "hr@import-e2e.test", name: "Import HR", role: "hr", active: true, exited: false, tv: 0 };
  await C("users").insertOne(hr2);
  const rows2 = [
    { name: "Imp One", email: "one@import-e2e.test", branch: "Bengaluru HQ", dept: "Engineering", desig: "Engineer" },
    { name: "Imp Two", email: "two@import-e2e.test", branch: " bengaluru  hq ", dept: "engineering", desig: "Lead" },
    { name: "Imp Three", email: "three@import-e2e.test", branch: "Mysuru", dept: "Sales" },
    { name: "Bad Row", email: "not-an-email", branch: "Nowhere", dept: "Ghost" },
  ];
  r = await imp(hr2, rows2, true);
  const addsOf = (x) => Object.fromEntries((x.j.adds ?? []).map((a) => [a.label, [...a.names].sort()]));
  let ad = addsOf(r);
  check("check lists the new branches and departments once each, spelling of the first use", r.status === 200 && JSON.stringify(ad.branch) === JSON.stringify(["Bengaluru HQ", "Mysuru"]) && JSON.stringify(ad.department) === JSON.stringify(["Engineering", "Sales"]), JSON.stringify(r.j.adds));
  check("... not the names that appear only on a row with errors", !JSON.stringify(r.j.adds).includes("Nowhere") && !JSON.stringify(r.j.adds).includes("Ghost"));
  let co2 = await C("companies").findOne({ _id: cid2 });
  check("the check writes nothing", co2.branches.length === 0 && co2.departments.length === 0 && !(await C("users").findOne({ email: "one@import-e2e.test" })));
  r = await imp(hr2, rows2, false);
  co2 = await C("companies").findOne({ _id: cid2 });
  check("import adds them to the company's lists", r.status === 200 && JSON.stringify([...co2.branches].sort()) === JSON.stringify(["Bengaluru HQ", "Mysuru"]) && JSON.stringify([...co2.departments].sort()) === JSON.stringify(["Engineering", "Sales"]), JSON.stringify({ b: co2.branches, d: co2.departments }));
  const two = await C("users").findOne({ email: "two@import-e2e.test" });
  check("people get the existing spelling", two?.branch === "Bengaluru HQ" && two?.dept === "Engineering" && two?.desig === "Lead", JSON.stringify({ b: two?.branch, d: two?.dept }));
  check("the import and the new lists are audited", !!(await C("audits").findOne({ cid: cid2, e: "employee", a: "import" })) || !!(await C("audits").findOne({ cid: cid2, sm: /Employee import/ })), "");
  r = await imp(hr2, rows2, true);
  check("importing the same file again creates nothing new", r.status === 200 && !(r.j.adds ?? []).length, JSON.stringify(r.j.adds));
  // (b) this suite's company, already converted: people are linked to the records by id
  await C("companies").updateOne({ _id: cid }, { $unset: { state: 1 } });
  r = await imp(P.hr, [{ name: "Imp Zero", email: "zero@e2e.test", branch: "Hyderabad" }], false);
  check("after migration, without a company state: refused with a clear reason", r.status === 400 && /state/i.test(r.j.error ?? ""), JSON.stringify(r.j));
  await C("companies").updateOne({ _id: cid }, { $set: { state: "Maharashtra" } });
  r = await imp(P.hr, [{ name: "Imp Four", email: "four@e2e.test", branch: "Chennai", dept: "Support" }, { name: "Imp Five", email: "five@e2e.test", branch: "pune", dept: "sales" }], false);
  const chennai = await C("branches").findOne({ cid, name: "Chennai" });
  const support = await C("departments").findOne({ cid, name: "Support" });
  const four = await C("users").findOne({ email: "four@e2e.test" });
  check("after migration: a Branch (in the company's state) and a Department record are made", r.status === 200 && chennai?.state === "Maharashtra" && !chennai?.isMain && !!support, JSON.stringify({ s: r.status, adds: r.j.adds, err: r.j.error }));
  check("  and the person is linked to them by id", !!four && String(four.branchId) === String(chennai?._id) && String(four.deptId) === String(support?._id), JSON.stringify({ b: four?.branchId, d: four?.deptId }));
  check("  an existing branch isn't made twice (case ignored)", (await C("branches").countDocuments({ cid, name: /^pune$/i })) === 1);
  check("  the main branch stays the only main branch", (await C("branches").countDocuments({ cid, isMain: true })) === 1);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
