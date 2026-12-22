// Permission matrix (Phase 1 exit gate). Run: npm test   (Node 22.18+ loads the .ts files directly)
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMS, SCOPES, SYSTEM_ROLES, can, reach, widest, legacyGrants } from "../src/lib/permissions.ts";
import { reportingChain, effectiveManager } from "../src/lib/reporting.ts";

// --- fixture: two branches, two departments in Pune, one team ---
const PUNE = "b-pune", BLR = "b-blr", SALES = "d-sales", OPS = "d-ops", ALPHA = "t-alpha";
const emp = (id, o = {}) => ({ id, branchId: PUNE, deptId: SALES, teamId: null, mgr: null, ...o });
const people = {
  self: emp("u-self", { teamId: ALPHA }),
  teammate: emp("u-mate", { teamId: ALPHA }),
  sameDept: emp("u-dept"),
  otherDept: emp("u-ops", { deptId: OPS }),
  otherBranch: emp("u-blr", { branchId: BLR, deptId: "d-blr-sales" }),
  directReportElsewhere: emp("u-rep", { branchId: BLR, deptId: "d-blr-sales", mgr: "u-self" }),
};
const role = (key) => SYSTEM_ROLES.find((r) => r.key === key);
const actorWith = (key, scope = role(key).defaultScope, scopeId = null) => ({
  id: "u-self", branchId: PUNE, deptId: SALES, teamId: ALPHA,
  grants: [{ role: key, perms: role(key).perms, scope, scopeId }],
});

// Expected visibility of each fixture person, per scope
const SEES = {
  self: ["self"],
  team: ["self", "teammate", "directReportElsewhere"],
  dept: ["self", "teammate", "sameDept", "directReportElsewhere"],
  branch: ["self", "teammate", "sameDept", "otherDept", "directReportElsewhere"],
  company: Object.keys(people),
};

// Simulates a Mongo $or over the clauses, to prove list queries match single-record checks
const matches = (r, t) => r === "all" || (r !== "none" && r.some((c) => String((c.field === "_id" ? t.id : t[c.field]) ?? "") === c.value));

test("every system role x every permission x every scope", () => {
  for (const r of SYSTEM_ROLES) for (const scope of SCOPES) {
    const a = actorWith(r.key, scope);
    for (const p of PERMS) {
      const held = r.perms.includes(p);
      assert.equal(can(a, p), held, `${r.key}/${scope} holds ${p}`);
      for (const [name, t] of Object.entries(people)) {
        const want = held && SEES[scope].includes(name);
        assert.equal(can(a, p, t), want, `${r.key}/${scope} ${p} on ${name}`);
        assert.equal(matches(reach(a, p), t), want, `reach ${r.key}/${scope} ${p} on ${name}`);
      }
    }
  }
});

test("branch manager is denied another branch, even with an explicit scopeId", () => {
  const a = actorWith("branch_manager", "branch", PUNE);
  assert.equal(can(a, "employee.view", people.otherBranch), false);
  assert.equal(can(a, "employee.view", people.otherDept), true);
  assert.deepEqual(reach(a, "salary.view"), "none");
});

test("custom role 'Area Supervisor' scoped to a branch sees only that branch", () => {
  const a = { id: "u-sup", branchId: BLR, grants: [{ role: "area_supervisor", perms: ["employee.view", "attendance.view"], scope: "branch", scopeId: PUNE }] };
  assert.equal(can(a, "employee.view", people.sameDept), true);
  assert.equal(can(a, "employee.view", people.otherBranch), false, "own branch is not implied when scopeId points elsewhere");
  assert.equal(can(a, "employee.edit", people.sameDept), false);
});

test("a scoped grant with no unit sees only self and direct reports", () => {
  const a = { id: "u-self", grants: [{ role: "branch_manager", perms: ["employee.view"], scope: "branch" }] };
  assert.equal(can(a, "employee.view", people.sameDept), false);
  assert.equal(can(a, "employee.view", people.directReportElsewhere), true);
});

test("renaming a branch changes nothing for id-based grants", () => {
  const a = actorWith("branch_manager");
  const before = can(a, "employee.view", { ...people.sameDept, branch: "Pune" });
  const after = can(a, "employee.view", { ...people.sameDept, branch: "Pune HQ" });
  assert.equal(before, true); assert.equal(after, true);
});

test("someone heading a team and a department gets the union", () => {
  const a = { id: "u-x", grants: [
    { role: "team_lead", perms: role("team_lead").perms, scope: "team", scopeId: "t-other" },
    { role: "dept_manager", perms: role("dept_manager").perms, scope: "dept", scopeId: OPS },
  ] };
  assert.equal(can(a, "leave.approve", people.otherDept), true);
  assert.equal(can(a, "leave.approve", { id: "z", teamId: "t-other" }), true);
  assert.equal(can(a, "leave.approve", people.sameDept), false);
  assert.equal(widest(a, "leave.approve"), "dept");
});

// --- legacy mapping: behaviour must not change before migration ---
const perms = (k) => role(k)?.perms ?? [];
const L = (u, orgV2 = false, hasReports = false) => ({ id: "me", branchId: null, deptId: null, grants: legacyGrants(u, { orgV2, hasReports, perms }) });
const legacyEmp = (o) => ({ id: "x", branch: "Pune", dept: "Sales", ...o });

test("legacy: company HR keeps every permission company-wide", () => {
  const a = L({ role: "hr", bscope: [] });
  for (const p of PERMS) assert.equal(can(a, p, legacyEmp({ branch: "Anywhere" })), true, p);
});

test("legacy: branch HR is limited by branch name", () => {
  const a = L({ role: "hr", bscope: ["Pune"] });
  assert.equal(can(a, "employee.edit", legacyEmp()), true);
  assert.equal(can(a, "employee.edit", legacyEmp({ branch: "Bengaluru" })), false);
  assert.deepEqual(reach(a, "employee.view"), [{ field: "_id", value: "me" }, { field: "mgr", value: "me" }, { field: "branch", value: "Pune" }]);
});

test("legacy: mscope managers see their dept / branch; others see only reports", () => {
  const d = L({ role: "emp", mscope: "dept", dept: "Sales" });
  assert.equal(can(d, "leave.approve", legacyEmp()), true);
  assert.equal(can(d, "leave.approve", legacyEmp({ dept: "Ops" })), false);
  const line = L({ role: "emp" }, false, true);
  assert.equal(can(line, "leave.approve", legacyEmp({ mgr: "me" })), true);
  assert.equal(can(line, "leave.approve", legacyEmp()), false);
  assert.equal(can(L({ role: "emp" }), "employee.view", legacyEmp()), false);
});

test("legacy: after migration, mscope / fin flags no longer grant anything", () => {
  assert.equal(can(L({ role: "emp", mscope: "branch", branch: "Pune" }, true), "employee.view", legacyEmp()), false);
  assert.equal(can(L({ role: "emp", fin: true }, true), "payment.release"), false);
  assert.equal(can(L({ role: "hr", bscope: [] }, true), "role.manage"), true, "company HR is never locked out");
});

// --- reporting lines ---
const units = {
  teams: new Map([[ALPHA, { lead: "u-tl", deptId: SALES }]]),
  depts: new Map([[SALES, { head: "u-dm", branchId: PUNE }]]),
  branches: new Map([[PUNE, { head: "u-bm" }], ["b-hq", { head: "u-main", isMain: true }]]),
};

test("reporting chain: TL -> dept -> branch -> main, no self, no duplicates", () => {
  const chain = (p) => reportingChain(p, units).map((l) => l.uid);
  assert.deepEqual(chain({ id: "u-1", teamId: ALPHA }), ["u-tl", "u-dm", "u-bm", "u-main"]);
  assert.deepEqual(chain({ id: "u-tl", teamId: ALPHA }), ["u-dm", "u-bm", "u-main"], "a TL reports to the dept head");
  assert.deepEqual(chain({ id: "u-1", mgr: "u-dm", teamId: ALPHA }), ["u-dm", "u-tl", "u-bm", "u-main"]);
  assert.equal(effectiveManager({ id: "u-main", branchId: "b-hq" }, units), null);
});

// --- required two-step login: who counts as staff, by grants rather than the role field ---
test("holdsSensitive: seeded HR, owner and Finance roles count; managers and plain employees don't", async () => {
  const { holdsSensitive } = await import("../src/lib/permissions.ts");
  for (const k of ["hr_admin", "md", "finance"]) assert.equal(holdsSensitive(actorWith(k)), true, k);
  for (const k of ["main_branch_manager", "branch_manager", "dept_manager", "team_lead", "employee"]) assert.equal(holdsSensitive(actorWith(k)), false, k);
});

test("holdsSensitive: an 'employee' given a custom role with salaries or payments counts, at any scope but self", async () => {
  const { holdsSensitive } = await import("../src/lib/permissions.ts");
  const withGrant = (perms, scope) => ({ id: "u-self", branchId: PUNE, deptId: SALES, teamId: ALPHA,
    grants: [{ role: "employee", perms: role("employee").perms, scope: "self" }, { role: "custom", perms, scope }] });
  for (const p of ["salary.view", "payment.release", "payroll.run", "settings.edit", "role.manage", "data.export_full"]) {
    for (const s of ["team", "dept", "branch", "company"]) assert.equal(holdsSensitive(withGrant([p], s)), true, `${p} @ ${s}`);
    assert.equal(holdsSensitive(withGrant([p], "self")), false, `${p} @ self is only their own records`);
  }
  assert.equal(holdsSensitive(withGrant(["leave.approve", "attendance.view"], "company")), false, "manager-only permissions");
});

test("holdsSensitive: legacy fin flag on an employee implies the Finance grant", async () => {
  const { holdsSensitive } = await import("../src/lib/permissions.ts");
  const perms = (k) => role(k)?.perms ?? [];
  const grants = legacyGrants({ role: "emp", fin: true }, { orgV2: false, hasReports: false, perms });
  assert.equal(holdsSensitive({ id: "u", grants }), true);
  assert.equal(holdsSensitive({ id: "u", grants: legacyGrants({ role: "emp" }, { orgV2: false, hasReports: true, perms }) }), false, "a line manager");
});
