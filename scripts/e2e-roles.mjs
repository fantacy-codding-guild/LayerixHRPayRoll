// End-to-end check of "who is this person?": HR adds one person of every kind, then each of them signs in and tries what
// they should reach and what they must not. Runs against a running app and a THROWAWAY database.
//
//   1. build, then start the app on the test database, mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:roles          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import { SignJWT } from "jose";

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
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), month = today.slice(0, 7);

// ---------------- seed: a company still on the old name lists ----------------
const cid = new ObjectId();
await C("companies").insertOne({ _id: cid, name: "E2E Roles Co", state: "Karnataka", branches: ["HQ", "Pune", "Delhi"], departments: ["Field", "Accounts"], weeklyOff: [0], autoSync: false, mail: { invite: false, published: false, approvals: false } });
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@roles-e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, ...o });
const S = {
  hr: mk("Owner HR", { role: "hr" }),
  hr2: mk("Second HR", { role: "hr" }),
  oldMgr: mk("Old Style Manager", { eid: "OLD1", branch: " pune", dept: "field", mscope: "branch", doj: "2024-01-01" }),
};
await C("users").insertMany(Object.values(S));

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
// a fresh token per call sidesteps the app's short session cache; `mfa` = signed in with a two-step code
const token = (id, mfa) => new SignJWT({ tv: 0, n: n++, ...(mfa ? { mfa: true } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject(String(id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body, mfa = false) {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { cookie: `sid=${await token(u._id ?? u, mfa)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = {}; try { j = JSON.parse(text); } catch { /* a page or a file */ }
  return { status: r.status, j, text, to: r.headers.get("location") ?? "" };
}
// a page: 200, or where it sends the person (Next answers a redirect in a layout with a 307 or inside the page)
async function page(u, path) {
  const r = await call(u, "GET", path);
  const to = r.to ? new URL(r.to, BASE).pathname : /NEXT_REDIRECT;[^;]*;([^;"]+);/.exec(r.text)?.[1] ?? "";
  return { status: r.status, to, text: r.text };
}
const names = (r) => (r.j.items ?? []).map((e) => e.name).sort();
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}

try {
  console.log("\n[1] The old name lists become one list by themselves");
  const both = await Promise.all([call(S.hr, "GET", "/api/org"), call(S.hr2, "GET", "/api/org/options")]); // two people at the same moment
  check("two HR people opening it together both get an answer", both.every((r) => r.status === 200), both.map((r) => `${r.status} ${r.j.error ?? ""}`).join(" | "));
  const br = await C("branches").find({ cid }).toArray(), dp = await C("departments").find({ cid }).toArray();
  check("each branch and department exists exactly once", eq(br.map((b) => b.name).sort(), ["Delhi", "HQ", "Pune"]) && eq(dp.map((d) => d.name).sort(), ["Accounts", "Field"]), JSON.stringify([br.map((b) => b.name), dp.map((d) => d.name)]));
  const B = Object.fromEntries(br.map((b) => [b.name, String(b._id)])), D = Object.fromEntries(dp.map((d) => [d.name, String(d._id)]));
  const om = await C("users").findOne({ _id: S.oldMgr._id });
  check("people are linked, spelling fixed", om.branch === "Pune" && String(om.branchId) === B.Pune && String(om.deptId) === D.Field, JSON.stringify({ b: om.branch, d: om.dept }));
  check("the old manager flag became a role, and the change is in the audit log", (await C("userroles").countDocuments({ uid: S.oldMgr._id, scope: "branch" })) === 1 && (await C("audits").countDocuments({ cid, a: "convert" })) === 1);
  let r = await call(S.hr, "PUT", "/api/settings", { branches: ["HQ", "Pune", "Delhi", "Goa"] });
  check("Settings no longer has a second list of branches", r.status === 400 && /Organisation/.test(r.j.error), `${r.status} ${r.j.error}`);
  await call(S.hr, "PUT", `/api/org/branches/${B.HQ}`, { name: "HQ", state: "Karnataka", isMain: true, active: true });

  console.log("\n[2] HR adds one person of every kind from the Add employee form");
  r = await call(S.hr, "POST", "/api/org/teams", { name: "Alpha", deptId: D.Field });
  const alpha = r.j.id;
  const P = {};
  let k = 0;
  const add = async (key, name, o = {}, by = S.hr) => {
    const x = await call(by, "POST", "/api/employees", { name, email: `${key.toLowerCase()}@roles-e2e.test`, eid: `R${++k}`, doj: "2025-01-01", basic: 20000, ...o });
    if (x.j.id) { P[key] = { _id: x.j.id, name }; await C("users").updateOne({ _id: new ObjectId(x.j.id) }, { $set: { active: true } }); }
    return x;
  };
  const pos = (kind, o = {}) => ({ position: { kind, ...o } });
  const added = [
    ["tech", await add("tech", "Tech Pune", { branch: "Pune", dept: "Field", teamId: alpha })],
    ["techDelhi", await add("techDelhi", "Tech Delhi", { branch: "Delhi", dept: "Field" })],
    ["acct", await add("acct", "Acct Pune", { branch: "Pune", dept: "Accounts" })],
    ["lead", await add("lead", "Lead Alpha", { branch: "Pune", dept: "Field", ...pos("team_lead", { teamId: alpha }) })],
    ["deptMgr", await add("deptMgr", "Mgr Accounts", { branch: "HQ", ...pos("dept_manager", { deptId: D.Accounts }) })],
    ["branchMgr", await add("branchMgr", "Mgr Delhi", { ...pos("branch_manager", { branchIds: [B.Delhi] }) })],
    ["branchHr", await add("branchHr", "HR Pune", { ...pos("branch_hr", { branchIds: [B.Pune] }) })],
    ["hrEmp", await add("hrEmp", "HR Employee", { branch: "HQ", ...pos("hr") })],
    ["fin", await add("fin", "Fin Employee", { branch: "HQ", dept: "Accounts", ...pos("finance") })],
    ["md", await add("md", "The Director", { branch: "HQ", ...pos("md") })],
  ];
  check("all ten are saved in one step each", added.every(([, x]) => x.status === 200), added.filter(([, x]) => x.status !== 200).map(([key, x]) => `${key}: ${x.status} ${x.j.error}`).join(" | "));
  const doc = async (key) => C("users").findOne({ _id: new ObjectId(P[key]._id) });
  const unit = async (col, id) => C(col).findOne({ _id: new ObjectId(id) });
  check("the department has its manager, the team its lead, the branch its head", String((await unit("departments", D.Accounts)).head) === P.deptMgr._id && String((await unit("teams", alpha)).lead) === P.lead._id && String((await unit("branches", B.Delhi)).head) === P.branchMgr._id);
  const [dm, bm, bh, ld] = [await doc("deptMgr"), await doc("branchMgr"), await doc("branchHr"), await doc("lead")];
  check("a head with no unit of their own is placed in the one they head", String(dm.deptId) === D.Accounts && bm.branch === "Delhi" && bh.branch === "Pune" && String(ld.teamId) === alpha, JSON.stringify({ dept: dm.dept, b: bm.branch, hr: bh.branch, t: ld.teamId }));
  r = await call(S.hr, "POST", "/api/employees", { name: "No Branch Mgr", email: "nb@roles-e2e.test", eid: "NB1", doj: "2025-01-01", ...pos("branch_manager") });
  check("a branch manager without a branch is refused, and nobody is half-created", r.status === 400 && !(await C("users").findOne({ email: "nb@roles-e2e.test" })), `${r.status} ${r.j.error}`);
  r = await call(S.hr, "POST", "/api/employees", { name: "Ghost Dept", email: "gd@roles-e2e.test", eid: "GD1", doj: "2025-01-01", dept: "Not A Dept" });
  check("a department that isn't on the Organisation screen is refused", r.status === 400, `${r.status} ${r.j.error}`);
  r = await call(S.hr, "GET", `/api/employees/${P.branchMgr._id}`);
  check("opening the person shows their role", r.j.position?.kind === "branch_manager" && eq(r.j.position.branchIds, [B.Delhi]), JSON.stringify(r.j.position));

  console.log("\n[3] Which pages each person gets");
  const home = async (key, path) => (await page(P[key] ?? S[key], path));
  for (const [key, own] of [["tech", "/me"], ["lead", "/me"], ["deptMgr", "/me"], ["branchMgr", "/me"], ["branchHr", "/hr"], ["hrEmp", "/hr"], ["fin", "/hr"], ["md", "/hr"]]) {
    const x = await home(key, "/");
    check(`${key} starts on ${own}`, x.to === own, `status ${x.status} to ${x.to}`);
  }
  let x = await home("branchMgr", "/hr");
  check("a branch manager can't open the HR pages", x.to === "/me", `status ${x.status} to ${x.to}`);
  x = await home("hr", "/me");
  check("a login-only HR has no employee pages", x.to === "/hr", `status ${x.status} to ${x.to}`);
  x = await home("hrEmp", "/me");
  check("HR who is also an employee has both", x.status === 200 && !x.to && x.text.includes("HR account") && x.text.includes("My account"), `status ${x.status} to ${x.to}`);
  x = await home("branchMgr", "/me/manage");
  check("a branch manager's menu: team pages, no payments", x.text.includes("Team overview") && x.text.includes("Branch manager") && !x.text.includes("Bank file formats"));
  x = await home("tech", "/me");
  check("an employee's menu has no team pages", x.status === 200 && !x.text.includes("Team overview") && !x.text.includes("Team attendance"));
  x = await home("branchHr", "/hr");
  check("a branch HR's menu: payroll, no settings or admin accounts", x.text.includes("Branch HR") && x.text.includes("Statutory reports") && !x.text.includes("Admin accounts") && !x.text.includes("Organisation and roles"));
  x = await home("fin", "/hr");
  check("Finance's menu: payments, no employee list", x.text.includes("Payout calendar") && !x.text.includes("/hr/employees"));

  console.log("\n[4] Lists stop at each person's branch, department or team");
  const list = async (key) => call(P[key], "GET", "/api/employees?limit=200");
  const PUNE = ["Acct Pune", "HR Pune", "Lead Alpha", "Old Style Manager", "Tech Pune"];
  check("team lead: the team", eq(names(await list("lead")), ["Lead Alpha", "Tech Pune"]), JSON.stringify(names(await list("lead"))));
  check("department manager: the department", eq(names(await list("deptMgr")), ["Acct Pune", "Fin Employee", "Mgr Accounts"]), JSON.stringify(names(await list("deptMgr"))));
  check("branch manager: the branch", eq(names(await list("branchMgr")), ["Mgr Delhi", "Tech Delhi"]), JSON.stringify(names(await list("branchMgr"))));
  check("branch HR: the branch", eq(names(await list("branchHr")), PUNE), JSON.stringify(names(await list("branchHr"))));
  check("MD: everyone", (await list("md")).j.total === 11, String((await list("md")).j.total));
  check("employee: refused", (await list("tech")).status === 403);
  const PAY = ["basic", "hra", "bank", "ifsc", "acc", "pan", "uan"];
  for (const key of ["lead", "deptMgr", "branchMgr"]) {
    const items = (await list(key)).j.items;
    check(`${key} sees no salary or bank field in the list`, items.length > 0 && items.every((e) => !PAY.some((f) => f in e)), JSON.stringify(Object.keys(items[0] ?? {})));
  }
  check("branch HR does see salaries in the branch", (await list("branchHr")).j.items.some((e) => e.basic === 20000));
  r = await call(P.branchMgr, "GET", `/api/employees/${P.tech._id}`);
  check("a branch manager can't open someone in another branch", r.status === 404, String(r.status));
  r = await call(P.branchHr, "GET", `/api/employees/${P.techDelhi._id}`);
  check("nor can a branch HR", r.status === 404, String(r.status));
  r = await call(P.branchHr, "GET", `/api/employees?limit=200&branch=${B.Delhi}`);
  check("asking for another branch by id returns nobody", r.status === 200 && r.j.total === 0, JSON.stringify([r.status, r.j.total]));
  r = await call(P.branchHr, "GET", "/api/employees/export?format=xlsx");
  const xl = await fetch(`${BASE}/api/employees/export?format=xlsx`, { headers: { cookie: `sid=${await token(P.branchHr._id)}` } });
  let cells = "";
  if (xl.ok) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await xl.arrayBuffer()); wb.worksheets[0].eachRow((row) => { cells += JSON.stringify(row.values); }); }
  check("the download has only the branch", xl.status === 200 && cells.includes("Tech Pune") && !cells.includes("Tech Delhi"), `status ${xl.status}`);
  check("managers can't download it", (await call(P.branchMgr, "GET", "/api/employees/export?format=xlsx")).status === 403);
  r = await call(P.branchHr, "GET", "/api/org/options");
  check("the form offers a branch HR only their branch and people", r.status === 200 && eq(r.j.branches.map((b) => b.name), ["Pune"]) && !r.j.people.some((p) => /Delhi|HR Employee/.test(p.name)) && r.j.can.roles === false, JSON.stringify([r.status, r.j.branches, r.j.can]));

  console.log("\n[5] Dashboards");
  await C("atts").insertMany([P.tech, P.techDelhi].map((p) => ({ cid, uid: new ObjectId(p._id), d: today, s: "P" })));
  r = await call(P.md, "GET", "/api/dashboard");
  const row = (name) => r.j.branches?.find((b) => b.name === name);
  check("MD: every branch with people and who is in", r.status === 200 && row("Pune")?.people === 5 && row("Pune")?.present === 1 && row("Delhi")?.people === 2 && r.j.seePay === true, JSON.stringify(r.j.branches));
  r = await call(P.md, "GET", `/api/dashboard?branch=${B.Delhi}`);
  check("... narrowed to one branch", r.j.headcount?.active === 2 && r.j.branches.length === 1, JSON.stringify(r.j.headcount));
  r = await call(P.branchHr, "GET", "/api/dashboard");
  check("branch HR: only Pune, no company backup notice", r.status === 200 && r.j.headcount.active === 5 && eq(r.j.branches.map((b) => b.name), ["Pune"]) && r.j.lastBackup === undefined, JSON.stringify([r.j.headcount, r.j.branches]));
  r = await call(P.branchHr, "GET", `/api/dashboard?branch=${B.Delhi}`);
  check("... and nothing for another branch", r.status === 200 && r.j.headcount.active === 0 && !r.j.top.length, JSON.stringify(r.j.headcount));
  r = await call(P.fin, "GET", "/api/dashboard");
  check("Finance: payroll totals, nobody's salary", r.status === 200 && r.j.seeTotals === true && r.j.seePay === false && !r.j.top.length && r.j.commitment === 0 && r.j.branches.every((b) => b.commitment === null), JSON.stringify([r.j.seePay, r.j.commitment]));
  for (const key of ["tech", "branchMgr"]) check(`${key}: refused`, (await call(P[key], "GET", "/api/dashboard")).status === 403);
  r = await call(P.branchMgr, "GET", "/api/team");
  check("a branch manager's overview: the people under them (not themselves), who is in, no pay", r.status === 200 && r.j.people === 1 && r.j.present === 1 && !/basic|gross|salary/i.test(JSON.stringify(r.j)), JSON.stringify(r.j));

  console.log("\n[6] Pages for company HR only");
  for (const path of ["/api/org", "/api/users", "/api/settings"]) for (const key of ["branchHr", "branchMgr", "fin", "md"]) {
    const s = (await call(P[key], "GET", path)).status;
    check(`${key} can't read ${path}`, s === 403, String(s));
  }
  check("HR who is an employee can", (await call(P.hrEmp, "GET", "/api/users")).status === 200);
  r = await call(P.hrEmp, "GET", "/api/users");
  check("Admin accounts also lists employees with office access", ["HR Pune", "HR Employee", "Fin Employee", "The Director"].every((nm) => r.j.staff.some((s) => s.name === nm)) && !r.j.staff.some((s) => s.name === "Mgr Delhi"), JSON.stringify(r.j.staff));

  console.log("\n[7] Nobody can hand themselves access");
  const form = async (key, o = {}) => { const e = await doc(key); return { name: e.name, email: e.email, eid: e.eid, doj: "2025-01-01", branch: e.branch ?? "", dept: e.dept ?? "", basic: e.basic ?? 0, mgr: "", ...o }; };
  r = await add("sneak", "Sneaky HR", { branch: "Pune", ...pos("hr") }, P.branchHr);
  check("a branch HR can't add a company HR", r.status === 403 && !(await C("users").findOne({ email: "sneak@roles-e2e.test" })), `${r.status} ${r.j.error}`);
  r = await add("newPune", "New Pune", { branch: "Pune", dept: "Field" }, P.branchHr);
  check("a branch HR can add an employee in the branch", r.status === 200, `${r.status} ${r.j.error}`);
  r = await add("newDelhi", "New Delhi Tech", { branch: "Delhi" }, P.branchHr);
  check("... but not in another branch", r.status === 404, `${r.status} ${r.j.error}`);
  r = await call(P.branchHr, "PUT", `/api/employees/${P.tech._id}`, await form("tech", pos("branch_manager", { branchIds: [B.Pune] })));
  check("a branch HR can't change someone's role", r.status === 403 && !(await unit("branches", B.Pune)).head, `${r.status} ${r.j.error}`);
  r = await call(P.hrEmp, "PUT", `/api/employees/${P.hrEmp._id}`, await form("hrEmp", pos("md")));
  check("HR can't change their own role", r.status === 403, `${r.status} ${r.j.error}`);
  r = await call(P.hrEmp, "PUT", `/api/employees/${P.hrEmp._id}`, await form("hrEmp", { basic: 99000 }));
  check("HR can't raise their own salary", r.status === 403 && (await doc("hrEmp")).basic === 20000, `${r.status} ${r.j.error}`);
  for (const [what, o] of [["stop their own PF", { pf: false }], ["start their own ESIC", { esic: true }]]) {
    r = await call(P.hrEmp, "PUT", `/api/employees/${P.hrEmp._id}`, await form("hrEmp", o));
    check(`... or ${what}`, r.status === 403 && /own pay/.test(r.j.error ?? ""), `${r.status} ${r.j.error}`);
  }
  r = await call(P.hrEmp, "POST", "/api/employees/import", { dryRun: false, rows: [{ _row: 2, name: "HR Employee", email: "hremp@roles-e2e.test", pf: "No" }] });
  check("... by import either", /your own row/.test(r.j.results?.[0]?.msg ?? "") && (await doc("hrEmp")).pf !== false, JSON.stringify(r.j));
  await C("users").updateOne({ _id: new ObjectId(P.hrEmp._id) }, { $set: { pf: false } });
  r = await call(P.hrEmp, "POST", "/api/employees/import", { dryRun: false, rows: [{ _row: 2, name: "HR Employee", email: "hremp@roles-e2e.test" }] });
  check("a blank PF column leaves it as it is", r.j.results?.[0]?.status === "updated" && (await doc("hrEmp")).pf === false, JSON.stringify(r.j));
  await C("users").updateOne({ _id: new ObjectId(P.hrEmp._id) }, { $set: { pf: true } });
  const ownRow = { _row: 2, name: "HR Employee", email: "hremp@roles-e2e.test" };
  for (const dryRun of [true, false]) {
    r = await call(P.hrEmp, "POST", "/api/employees/import", { dryRun, rows: [{ ...ownRow, basic: 99000 }] });
    check(`... nor through an import${dryRun ? " (check)" : ""}`, /your own row/.test(r.j.results?.[0]?.msg ?? "") && (await doc("hrEmp")).basic === 20000, JSON.stringify(r.j));
  }
  r = await call(P.hrEmp, "POST", "/api/employees/import", { dryRun: false, rows: [{ ...ownRow, basic: 20000, desig: "HR Lead" }, { _row: 3, name: "Acct Pune", email: "acct@roles-e2e.test", basic: 21000 }] });
  check("... but other details, and someone else's pay, can be imported; the pay change is in the salary history", r.j.results?.every((q) => q.status === "updated") && (await doc("hrEmp")).desig === "HR Lead" && (await doc("acct")).basic === 21000 && (await C("salaryrevs").countDocuments({ uid: new ObjectId(P.acct._id), "old.basic": 20000, "now.basic": 21000 })) === 1, JSON.stringify(r.j));
  r = await call(P.hrEmp, "POST", `/api/employees/${P.hrEmp._id}/status`, { action: "left" });
  check("HR can't change their own status", r.status === 403, `${r.status} ${r.j.error}`);
  for (const key of ["branchMgr", "fin", "md"]) {
    r = await call(P[key], "PUT", `/api/employees/${P.techDelhi._id}`, await form("techDelhi", { basic: 1 }));
    check(`${key} can't edit an employee`, r.status === 403 || r.status === 404, `${r.status} ${r.j.error}`);
  }

  console.log("\n[8] Changing who someone is");
  r = await call(S.hr, "PUT", `/api/employees/${P.deptMgr._id}`, await form("deptMgr", pos("employee")));
  check("department manager -> employee: the department has no head and the access is gone", r.status === 200 && !(await unit("departments", D.Accounts)).head && (await call(P.deptMgr, "GET", "/api/employees")).status === 403, `${r.status} ${r.j.error}`);
  r = await call(S.hr, "PUT", `/api/employees/${P.branchMgr._id}`, await form("branchMgr", pos("branch_manager", { branchIds: [B.Delhi, B.Pune] })));
  check("a second branch: they now see both", r.status === 200 && names(await list("branchMgr")).includes("Tech Pune") && names(await list("branchMgr")).includes("Tech Delhi"), `${r.status} ${r.j.error}`);
  r = await call(S.hr, "PUT", `/api/employees/${P.techDelhi._id}`, await form("techDelhi", pos("branch_manager", { branchIds: [B.Delhi] })));
  check("a new head replaces the old one, who keeps only the other branch", r.status === 200 && String((await unit("branches", B.Delhi)).head) === P.techDelhi._id && !names(await list("branchMgr")).includes("Tech Delhi") && names(await list("branchMgr")).includes("Tech Pune"), `${r.status} ${r.j.error} ${JSON.stringify(names(await list("branchMgr")))}`);
  r = await call(S.hr, "PUT", `/api/employees/${P.branchHr._id}`, await form("branchHr"));
  check("saving other details without touching the role leaves it alone", r.status === 200 && (await call(P.branchHr, "GET", "/api/dashboard")).status === 200, `${r.status} ${r.j.error}`);
  check("role changes are in the audit log", (await C("audits").countDocuments({ cid, a: "position" })) >= 8, String(await C("audits").countDocuments({ cid, a: "position" })));

  console.log("\n[9] An HR login becomes an employee, and the company always keeps an HR");
  const again = (by, email, o = {}) => call(by, "POST", "/api/employees", { name: "Same Email", email, eid: "SE1", doj: "2025-01-01", branch: "Pune", ...o });
  r = await again(S.hr, S.hr2.email);
  check("adding someone whose email is an HR login says so and leads to that login", r.status === 409 && /HR login of Second HR/.test(r.j.error) && r.j.go?.href === `/hr/employees/new?account=${S.hr2._id}`, JSON.stringify(r.j));
  r = await again(S.hr, S.hr.email);
  check("your own login: someone else in HR must do it", r.status === 409 && /your own login/.test(r.j.error) && r.j.go?.href === "/hr/users", JSON.stringify(r.j));
  r = await again(S.hr, "acct@roles-e2e.test");
  check("an existing employee's email leads to their page", r.status === 409 && /Acct Pune/.test(r.j.error) && r.j.go?.href === `/hr/employees/${P.acct._id}`, JSON.stringify(r.j));
  const hid = [await again(P.branchHr, S.hr2.email), await again(P.branchHr, "techdelhi@roles-e2e.test")];
  check("a branch HR isn't told whose email it is outside their branch", hid.every((x) => x.status === 409 && !x.j.go && !/Second HR|Tech Delhi/.test(x.j.error)), JSON.stringify(hid.map((x) => x.j)));
  r = await call(S.hr, "POST", "/api/users", { name: "Same Email", email: S.hr2.email, role: "md" });
  check("the same for a login-only account, and nobody was created", r.status === 409 && r.j.go?.href === "/hr/users" && !(await C("users").findOne({ name: "Same Email" })), JSON.stringify(r.j));
  r = await call(S.hr, "GET", `/api/org/options?account=${S.hr2._id}`);
  check("the form starts from the account's name and role", r.j.account?.name === "Second HR" && r.j.account.position.kind === "hr", JSON.stringify(r.j.account));
  r = await call(S.hr, "POST", "/api/employees", { from: String(S.hr2._id), name: "Second HR", email: S.hr2.email, eid: "HR2", doj: "2025-01-01", branch: "Pune", basic: 30000, ...pos("branch_manager", { branchIds: [B.Pune] }) });
  const conv = await C("users").findOne({ _id: S.hr2._id });
  check("same login, now a branch manager with an employee record", r.status === 200 && conv.role === "emp" && conv.eid === "HR2" && String((await unit("branches", B.Pune)).head) === String(S.hr2._id), `${r.status} ${r.j.error}`);
  check("... and no longer HR", (await call(S.hr2, "GET", "/api/users")).status === 403 && (await call(S.hr2, "GET", "/api/team")).status === 200);
  r = await call(P.hrEmp, "PUT", `/api/users/${S.hr._id}`, { role: "md" });
  check("with another company HR there, one can be changed", r.status === 200, `${r.status} ${r.j.error}`);
  await call(P.hrEmp, "PUT", `/api/users/${S.hr._id}`, { role: "hr" });
  await call(S.hr, "PUT", `/api/employees/${P.hrEmp._id}`, await form("hrEmp", pos("employee")));
  r = await call(S.hr, "PUT", `/api/users/${S.hr._id}`, { role: "md" });
  check("the last company HR can't step down", r.status === 400 || r.status === 409, `${r.status} ${r.j.error}`);
  await call(S.hr, "PUT", `/api/employees/${P.hrEmp._id}`, await form("hrEmp", pos("hr")));
  // an HR login that also holds HR role rows (from the old branch limits, or given by hand) really stops being HR
  const hrRole = await C("roles").findOne({ cid, key: "hr_admin" });
  const left = mk("Leftover HR", { role: "hr", bscope: ["Pune"] });
  await C("users").insertOne(left);
  await C("userroles").insertMany([{ cid, uid: left._id, roleId: hrRole._id, scope: "branch", scopeId: new ObjectId(B.Pune), src: "migration" }, { cid, uid: left._id, roleId: hrRole._id, scope: "company" }]);
  check("(before) they are HR", (await call(left, "GET", "/api/employees")).status === 200);
  r = await call(S.hr, "PUT", `/api/users/${left._id}`, { role: "fin" });
  check("changed to Finance: every HR role row is gone", r.status === 200 && (await C("userroles").countDocuments({ uid: left._id, roleId: hrRole._id })) === 0 && (await call(left, "GET", "/api/users")).status === 403 && (await call(left, "GET", "/api/dashboard")).j.seePay === false, `${r.status} ${r.j.error}`);
  r = await call(S.hr, "POST", "/api/users", { name: "Login Finance", email: "lf@roles-e2e.test", role: "fin" });
  await C("users").updateOne({ email: "lf@roles-e2e.test" }, { $set: { active: true } });
  check("a login-only Finance account works from the start", r.status === 200 && r.j.emailed === false && (await call(r.j.id, "GET", "/api/dashboard")).j.seeTotals === true, `${r.status} ${r.j.error}`);

  console.log("\n[10] Nobody marks their own salary as paid");
  await C("payslips").insertMany([P.hrEmp, P.acct].map((p, i) => ({ cid, uid: new ObjectId(p._id), m: month, name: p.name, eid: `P${i}`, gross: 20000, net: 20000, pub: true, paid: false })));
  r = await call(P.hrEmp, "POST", "/api/payroll/bulk", { m: month, paid: true });
  check("marking salaries as paid needs two-step login", r.status === 403, `${r.status} ${r.j.error}`);
  r = await call(P.hrEmp, "POST", "/api/payroll/bulk", { m: month, paid: true }, true);
  const paid = Object.fromEntries((await C("payslips").find({ cid, m: month }).toArray()).map((p) => [p.name, !!p.paid]));
  check("\"Mark credited\" for all skips their own payslip and says so", r.status === 200 && r.j.ownLeft === true && paid["Acct Pune"] === true && paid["HR Employee"] === false, `${r.status} ${JSON.stringify([r.j, paid])}`);

  console.log("\n[11] The Excel import sets managers");
  const rows = [
    { name: "Imp Worker", email: "w@imp-roles.test", eid: "I1", branch: "Goa", dept: "Service", team: "Night", mgr: "I3", gender: "Male" },
    { name: "Imp Lead", email: "l@imp-roles.test", eid: "I2", branch: "Goa", dept: "Service", team: "Night", posn: "Team lead" },
    { name: "Imp Branch", email: "b@imp-roles.test", eid: "I3", branch: "Goa", posn: "Branch manager" },
    { name: "Imp HR", email: "h@imp-roles.test", eid: "I4", branch: "Goa", posn: "HR" },
    { name: "Imp Lost", email: "x@imp-roles.test", eid: "I5", mgr: "nobody@imp-roles.test" },
    { name: "Imp Second Head", email: "s@imp-roles.test", eid: "I6", branch: "Goa", posn: "Branch manager" },
  ].map((o, i) => ({ _row: i + 2, ...o }));
  const people = rows.flatMap((o) => [o.email, o.eid]);
  const err = (res, row) => res.j.results?.find((q) => q.row === row && q.status === "error")?.msg ?? "";
  r = await call(S.hr, "POST", "/api/employees/import", { dryRun: true, rows, people });
  check("the check lists the new branch, department and team", eq((r.j.adds ?? []).map((a) => [a.label, a.names]), [["branch", ["Goa"]], ["department", ["Service"]], ["team", ["Night (Service)"]]]), JSON.stringify(r.j.adds));
  check("HR from a file, an unknown manager and a second head are refused with a reason", /can't be given from a file/.test(err(r, 5)) && /not in this file/.test(err(r, 6)) && /already the branch manager/.test(err(r, 7)), JSON.stringify(r.j.results));
  check("the check writes nothing", !(await C("users").findOne({ email: "w@imp-roles.test" })) && !(await C("branches").findOne({ cid, name: "Goa" })));
  r = await call(S.hr, "POST", "/api/employees/import", { dryRun: false, rows, people });
  const link = await call(S.hr, "POST", "/api/employees/import", { dryRun: false, link: true, rows });
  const [w, l, b] = await Promise.all(["w", "l", "b"].map((q) => C("users").findOne({ email: `${q}@imp-roles.test` })));
  const goa = await C("branches").findOne({ cid, name: "Goa" }), night = await C("teams").findOne({ cid, name: "Night" });
  check("people, team, manager, lead and branch head are all set", !!w && String(w.mgr) === String(b?._id) && String(w.teamId) === String(night?._id) && w.gender === "m" && String(night?.lead) === String(l?._id) && String(goa?.head) === String(b?._id), JSON.stringify({ r: r.j.results, link: link.j.results, goa: goa?.head, lead: night?.lead }));
  r = await call(S.hr, "POST", "/api/employees/import", { dryRun: false, link: true, rows: [{ _row: 9, name: "The Director", email: "md@roles-e2e.test", posn: "Employee" }, { _row: 10, name: "Imp Worker", email: "w@imp-roles.test", mgr: "I1" }] });
  check("the second pass can't strip an MD of the role or make someone their own manager", /change it on their page/.test(err(r, 9)) && /report to themselves/.test(err(r, 10)) && (await call(P.md, "GET", "/api/dashboard")).status === 200, JSON.stringify(r.j.results));
  check("a branch HR can't use the import", (await call(P.branchHr, "POST", "/api/employees/import", { dryRun: true, rows: [rows[0]] })).status === 403);

  console.log("\n[12] Removing someone");
  r = await call(S.hr, "DELETE", `/api/employees/${P.newPune._id}`);
  check("needs a reason", r.status === 400, `${r.status} ${r.j.error}`);
  r = await call(S.hr, "DELETE", `/api/employees/${P.newPune._id}`, { reason: "Added twice" });
  const gone = await doc("newPune");
  check("then they leave the lists but the record stays", r.status === 200 && !!gone?.deletedAt && !names(await list("branchHr")).includes("New Pune"), `${r.status} ${r.j.error}`);

  console.log("\n[13] HR marks the past working days someone missed");
  const pm = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 2, 1)).toISOString().slice(0, 7); // last month: all of it is over
  const W = Array.from({ length: 31 }, (_, i) => `${pm}-${String(i + 1).padStart(2, "0")}`).filter((d) => { const x = new Date(d + "T00:00:00Z"); return x.toISOString().startsWith(pm) && x.getUTCDay() !== 0; });
  const techId = new ObjectId(P.tech._id), att = (d) => C("atts").findOne({ uid: techId, d });
  await C("users").updateOne({ _id: techId }, { $set: { doj: W[2] } });
  await C("atts").insertOne({ cid, uid: techId, d: W[3], s: "WFH", tin: "09:30" });
  await C("reqs").insertOne({ cid, uid: techId, ty: "leave", st: "pending", d: { c: "CL", from: W[4], to: W[4] } });
  await C("companies").updateOne({ _id: cid }, { $push: { holidays: { d: W[5], n: "Test holiday" } } });
  const open = [W[2], ...W.slice(6)], q = `/api/attendance?m=${pm}&uid=${P.tech._id}`, fillDays = (by, o = {}) => call(by, "POST", "/api/attendance/fill", { uid: P.tech._id, m: pm, days: open.slice(0, 3), s: "P", why: "Forgot to mark", ...o });
  const line = async () => (await call(S.hr, "GET", `/api/attendance/summary?m=${pm}`)).j.rows?.find((x) => x.id === P.tech._id);
  r = await call(S.hr, "GET", q);
  check("HR sees the missed days: not before joining, on leave, on a holiday, on Sundays or already marked", eq(r.j.missed, open) && r.j.rights === "hr" && eq(r.j.fillable, open), JSON.stringify({ m: r.j.missed, f: r.j.rights }));
  const lop0 = (await line())?.lop;
  const no = await Promise.all([fillDays(P.tech), fillDays(P.lead), fillDays(P.branchMgr), fillDays(P.md), fillDays(P.fin)]);
  check("the employee, a team lead, another branch's manager, the MD and Finance can't", no.every((x) => x.status === 403), no.map((x) => x.status).join());
  check("a branch HR can't for another branch", (await fillDays(P.branchHr, { uid: P.techDelhi._id })).status === 403);
  r = await fillDays(P.hrEmp, { uid: P.hrEmp._id });
  check("HR can't fill their own missed days", r.status === 403 && /your own/.test(r.j.error), `${r.status} ${r.j.error}`);
  const CAPS = P.hrEmp._id.toUpperCase(), mine13 = () => C("atts").countDocuments({ uid: new ObjectId(P.hrEmp._id), d: { $regex: `^${pm}` } });
  const caps = await Promise.all([fillDays(P.hrEmp, { uid: CAPS }), call(P.hrEmp, "POST", "/api/attendance", { uid: CAPS, d: W[6], s: "P", why: "My own day" }), call(P.hrEmp, "GET", `/api/attendance?m=${pm}&uid=${CAPS}`)]);
  check("... nor by writing their own id in capitals, on the one-day route either", caps[0].status >= 400 && caps[1].status === 400 && caps[2].j.self === true && caps[2].j.rights === null && (await mine13()) === 0, JSON.stringify({ st: caps.map((x) => x.status), self: caps[2].j.self, rows: await mine13() }));
  const bad = await Promise.all([fillDays(S.hr, { why: " " }), fillDays(S.hr, { s: "X" }), fillDays(S.hr, { days: [] }), fillDays(S.hr, { days: [W[3], W[4], W[5], today] })]);
  check("needs a reason, a status and days that are really missed", eq(bad.map((x) => x.status), [400, 400, 400, 409]) && !(await C("atts").countDocuments({ uid: techId, by: { $exists: true } })), bad.map((x) => `${x.status} ${x.j.error}`).join(" | "));
  r = await fillDays(P.branchHr, { days: [...open.slice(0, 3), W[3]] });
  const own = await att(W[3]), filled = await att(open[0]);
  check("their branch HR marks three days; the day the employee marked is untouched", r.j.marked === 3 && r.j.skipped === 1 && own.s === "WFH" && !own.by && filled.s === "P" && filled.bn === "HR Pune" && filled.why === "Forgot to mark" && String(filled.cid) === String(cid), JSON.stringify({ r: r.j, own, filled }));
  await C("companies").updateOne({ _id: cid }, { $set: { lockedMonths: [pm] } });
  const lk = await call(S.hr, "GET", q); r = await fillDays(S.hr, { days: open });
  check("not in a month locked for payroll", r.status === 423 && lk.j.fillable.length === 0, `${r.status} ${r.j.error}`);
  await C("companies").updateOne({ _id: cid }, { $set: { lockedMonths: [] } });
  const both13 = await Promise.all([fillDays(S.hr, { days: open }), fillDays(P.hrEmp, { days: open })]); // two HR people at the same moment
  const rest = await C("atts").countDocuments({ uid: techId, by: { $exists: true } }), after = await line();
  check("company HR marks the rest; two at once never make a day twice", both13.some((x) => x.status === 200) && both13.every((x) => [200, 409].includes(x.status)) && both13.reduce((a, x) => a + (x.j.marked ?? 0), 0) === open.length - 3 && rest === open.length, JSON.stringify({ b: both13.map((x) => [x.status, x.j]), rest, n: open.length }));
  check("those days no longer count as loss of pay; only the day with leave waiting for approval still does", after?.unmarked === 1 && lop0 - after.lop === open.length, JSON.stringify({ lop0, after, n: open.length }));
  check("who marked them is in the audit log", (await C("audits").countDocuments({ cid, e: "attendance", r: P.tech._id, sm: /missed day/ })) >= 2);
} catch (e) {
  fail++; console.log("  FAIL  the suite stopped:", e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
