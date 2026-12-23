// Who a person is -> which pages they use, what is on their menu, and what an import file may set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SYSTEM_ROLES, accessOf, can, manages, holdsSensitive } from "../src/lib/permissions.ts";
import { POSITIONS, POSITION_KINDS, positionFromText, positionInfo, same } from "../src/lib/positionkinds.ts";
import { employeeNav, managerNav, staffNav, workspaces } from "../src/lib/nav.ts";
import { cleanEmp } from "../src/lib/import.ts";
import { canonical } from "../src/lib/orgmigrate.ts";

const PUNE = "b-pune", BLR = "b-blr", SALES = "d-sales", ALPHA = "t-alpha";
const perms = (key) => SYSTEM_ROLES.find((r) => r.key === key).perms;
const g = (role, scope, scopeId = null) => ({ role, perms: perms(role), scope, scopeId });
const own = g("employee", "self");
const actor = (...grants) => ({ id: "u-me", branchId: PUNE, deptId: SALES, teamId: ALPHA, grants: [own, ...grants] });
const WHO = {
  employee: actor(),
  team_lead: actor(g("team_lead", "team", ALPHA)),
  dept_manager: actor(g("dept_manager", "dept", SALES)),
  branch_manager: actor(g("branch_manager", "branch", PUNE)),
  branch_hr: actor(g("hr_admin", "branch", PUNE)),
  hr: actor(g("hr_admin", "company")),
  finance: actor(g("finance", "company")),
  md: actor(g("md", "company")),
};
const hrefs = (nav) => nav.flatMap((x) => ("href" in x ? [x.href] : []));

test("access follows the roles held, not the account type", () => {
  const on = (k, role = "emp") => Object.entries(accessOf(role, WHO[k])).filter(([, v]) => v).map(([x]) => x).join();
  assert.equal(on("employee"), "emp");
  for (const k of ["team_lead", "dept_manager", "branch_manager"]) assert.equal(on(k), "emp", `${k} works from the employee pages`);
  assert.equal(on("branch_hr"), "emp,hr,staff");
  assert.equal(on("hr"), "emp,hr,hrAll,staff");
  assert.equal(on("finance"), "emp,fin,staff");
  assert.equal(on("md"), "emp,md,staff");
  assert.equal(on("hr", "hr"), "hr,hrAll,staff", "a login-only HR has no employee pages");
});

test("a company role held at a small scope opens nothing", () => {
  assert.equal(accessOf("emp", actor(g("md", "branch", PUNE))).staff, false);
  assert.equal(accessOf("emp", actor(g("hr_admin", "team", ALPHA))).staff, false);
});

test("menus: managers get team pages, never pay, payroll or settings", () => {
  for (const k of ["team_lead", "dept_manager", "branch_manager"]) {
    const nav = hrefs(managerNav(accessOf("emp", WHO[k]), WHO[k], true));
    for (const h of ["/me/manage", "/me/people", "/me/team", "/me/team-leave", "/me/approvals"]) assert.ok(nav.includes(h), `${k} has ${h}`);
    for (const h of ["/me/payments", "/me/bank-formats", "/me/payroll-review"]) assert.ok(!nav.includes(h), `${k} must not have ${h}`);
    assert.equal(holdsSensitive(WHO[k]), false, `${k} holds nothing that reaches salaries or money`);
  }
  const emp = hrefs(employeeNav(accessOf("emp", WHO.employee), WHO.employee, false));
  assert.ok(!emp.some((h) => ["/me/manage", "/me/people", "/me/team", "/me/team-leave", "/me/approvals", "/me/delegation"].includes(h)), emp.join());
});

test("accounts to switch between: a manager has two, an employee one", () => {
  const keys = (k, role = "emp", approves = false) => workspaces(accessOf(role, WHO[k]), WHO[k], approves).map((w) => `${w.label}:${w.href}`).join(" ");
  assert.equal(keys("employee"), "My account:/me");
  for (const k of ["team_lead", "dept_manager", "branch_manager"]) assert.equal(keys(k, "emp", true), "Manager account:/me/manage My account:/me", k);
  assert.equal(keys("employee", "emp", true), "Manager account:/me/approvals My account:/me", "standing in for a manager");
  for (const k of ["hr", "branch_hr"]) assert.equal(keys(k, "emp", true), "HR account:/hr My account:/me", "HR marks and approves from the HR pages");
  assert.equal(keys("finance"), "Finance account:/hr My account:/me");
  assert.equal(keys("md"), "Director account:/hr My account:/me");
  assert.equal(keys("hr", "hr"), "HR account:/hr", "a login-only HR has nothing to switch to");
  const finHead = actor(g("finance", "company"), g("dept_manager", "dept", SALES));
  assert.deepEqual(workspaces(accessOf("emp", finHead), finHead, true).map((w) => w.key), ["hr", "mgr", "me"], "Finance who also heads a department");
});

test("menus: a branch HR has no company-wide pages; Finance and the owner have their own", () => {
  const nav = (k) => hrefs(staffNav(accessOf("emp", WHO[k]), WHO[k]));
  const company = ["/hr/org", "/hr/users", "/hr/settings", "/hr/company", "/hr/audit", "/hr/announcements", "/hr/approval-rules", "/hr/leave"];
  for (const h of company) { assert.ok(nav("hr").includes(h), `company HR has ${h}`); assert.ok(!nav("branch_hr").includes(h), `branch HR must not have ${h}`); assert.ok(!nav("finance").includes(h), `Finance must not have ${h}`); }
  for (const h of ["/hr", "/hr/employees", "/hr/payroll", "/hr/attendance", "/hr/approvals"]) assert.ok(nav("branch_hr").includes(h), `branch HR has ${h}`);
  assert.ok(nav("hr").includes("/hr/file-storage") && nav("finance").includes("/hr/file-storage") && !nav("branch_hr").includes("/hr/file-storage"), "document storage: company HR and Finance");
  assert.ok(nav("finance").includes("/hr/payments") && !nav("finance").includes("/hr/employees") && !nav("finance").includes("/hr/payroll"), nav("finance").join());
  assert.ok(nav("md").includes("/hr/employees") && !nav("md").includes("/hr/settings"), nav("md").join());
});

test("menus never show a heading with nothing under it", () => {
  for (const k of POSITION_KINDS) for (const nav of [staffNav(accessOf("emp", WHO[k]), WHO[k]), managerNav(accessOf("emp", WHO[k]), WHO[k], true), employeeNav(accessOf("emp", WHO[k]), WHO[k], false)])
    nav.forEach((x, i) => { if ("section" in x) assert.ok(nav[i + 1] && !("section" in nav[i + 1]), `${k}: "${x.section}" is empty`); });
});

test("manages: heads and line managers, not HR, not yourself, not another branch", () => {
  const pune = { id: "u-1", branchId: PUNE, deptId: "d-x" }, blr = { id: "u-2", branchId: BLR };
  assert.equal(manages(WHO.branch_manager, "leave.approve", pune), true);
  assert.equal(manages(WHO.branch_manager, "leave.approve", blr), false);
  assert.equal(manages(WHO.branch_manager, "leave.approve", { ...pune, id: "u-me" }), false);
  assert.equal(can(WHO.hr, "leave.approve", pune), true);
  assert.equal(manages(WHO.hr, "leave.approve", pune), false, "HR acts as HR, not as the manager");
});

test("only the managing roles can come from a file", () => {
  assert.deepEqual(POSITIONS.map((p) => p.key), [...POSITION_KINDS]);
  assert.deepEqual(POSITIONS.filter((p) => !p.office).map((p) => p.key), ["employee", "team_lead", "dept_manager", "branch_manager"]);
  assert.deepEqual(POSITIONS.filter((p) => p.loginOnly).map((p) => p.key), ["hr", "finance", "md"]);
  const row = { name: "Asha Rao", email: "asha@x.test" };
  for (const t of ["HR", "Company HR", "Branch HR", "Finance", "MD / Director", "owner"]) assert.match(cleanEmp({ ...row, posn: t, branch: "Pune" }).error ?? "", /can't be given from a file/, t);
});

test("the Role column: common spellings, an unknown word, an empty cell", () => {
  for (const [t, k] of [["Employee", "employee"], ["Team Lead", "team_lead"], ["team-leader", "team_lead"], ["Dept. Manager", "dept_manager"], ["DEPARTMENT HEAD", "dept_manager"], ["branch manager", "branch_manager"]]) assert.equal(positionFromText(t), k, t);
  assert.equal(positionFromText("  "), undefined);
  assert.equal(positionFromText("Wizard"), null);
  assert.ok(cleanEmp({ name: "Asha Rao", email: "a@x.test", posn: "Wizard" }).error);
});

test("a manager row must name the unit they head; a team needs its department", () => {
  const row = { name: "Asha Rao", email: "asha@x.test" };
  assert.match(cleanEmp({ ...row, posn: "Branch manager" }).error, /branch column/);
  assert.match(cleanEmp({ ...row, posn: "Department manager" }).error, /department column/);
  assert.match(cleanEmp({ ...row, posn: "Team lead", dept: "Field" }).error, /team column/);
  assert.match(cleanEmp({ ...row, team: "Alpha" }).error, /department column/);
  const ok = cleanEmp({ ...row, posn: "Team lead", dept: "Field", team: "Alpha", mgr: "E001", gender: "Female" });
  assert.deepEqual(ok.data, { name: "Asha Rao", email: "asha@x.test", dept: "Field", team: "Alpha", mgr: "E001", posn: "team_lead", gender: "f" });
  assert.match(cleanEmp({ ...row, gender: "x" }).error, /gender/);
});

test("same position whatever the order of the branches", () => {
  const p = (o) => ({ kind: "branch_manager", branchIds: [], deptId: null, teamId: null, ...o });
  assert.equal(same(p({ branchIds: ["a", "b"] }), p({ branchIds: ["b", "a"] })), true);
  assert.equal(same(p({ branchIds: ["a"] }), p({ branchIds: ["a", "b"] })), false);
  assert.equal(same(p({}), p({ kind: "employee" })), false);
  assert.equal(positionInfo("md").label, "MD / Director");
});

test("converting names: one record per name, the company list's spelling wins, then the most used", () => {
  const { names, merges } = canonical([["Pune", 1000, true], [" pune", 1, false], ["PUNE ", 1, false], ["delhi", 1, false], ["Delhi", 2, false], ["", 1, false], [null, 1, false]]);
  assert.deepEqual([...names], [["pune", "Pune"], ["delhi", "Delhi"]]);
  assert.equal(merges.length, 2);
});
