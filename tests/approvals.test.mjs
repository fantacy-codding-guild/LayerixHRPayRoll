// Approval policy engine (Phase 2). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPolicy, resolveSteps, personStepActor, actingFor, amountOf, isStepKind, DEFAULT_STEPS } from "../src/lib/approvals.ts";

// Pune branch (head bm) > Sales dept (head dm) > Alpha team (lead tl); HQ is the main branch (head main)
const units = {
  teams: new Map([["t-alpha", { lead: "tl", deptId: "d-sales" }]]),
  depts: new Map([["d-sales", { head: "dm", branchId: "b-pune" }], ["d-empty", { head: null, branchId: "b-pune" }]]),
  branches: new Map([["b-pune", { head: "bm" }], ["b-hq", { head: "main", isMain: true }]]),
};
const staff = { id: "e1", teamId: "t-alpha", deptId: "d-sales", branchId: "b-pune" };
const uids = (snaps) => snaps.map((s) => s.uid ?? s.role ?? s.r);

const POLICIES = [
  { type: "reimb", minAmount: 0, maxAmount: 5000, steps: ["team_lead", "dept_manager"] },
  { type: "reimb", minAmount: 5000.01, steps: ["team_lead", "dept_manager", "branch_manager", "hr"] },
  { type: "loan", steps: ["dept_manager", "hr", "finance"] },
  { type: "leave", steps: ["team_lead", "dept_manager"] },
  { type: "reimb", deptId: "d-sales", minAmount: 100000, steps: ["main_manager", "finance"] },
  { type: "reimb", minAmount: 0, steps: ["hr"], active: false },
];

test("policy matching: amount bands, specificity, inactive ignored", () => {
  const m = (amount, extra = {}) => matchPolicy(POLICIES, { type: "reimb", amount, branchId: "b-pune", deptId: "d-sales", ...extra })?.steps;
  assert.deepEqual(m(5000), ["team_lead", "dept_manager"], "up to Rs 5,000");
  assert.deepEqual(m(5001), ["team_lead", "dept_manager", "branch_manager", "hr"], "above Rs 5,000");
  assert.deepEqual(m(200000), ["main_manager", "finance"], "the department policy beats the company one");
  assert.deepEqual(m(200000, { deptId: "d-ops" }), ["team_lead", "dept_manager", "branch_manager", "hr"], "other departments use the company policy");
  assert.equal(matchPolicy(POLICIES, { type: "help", amount: 0 }), null);
  assert.equal(matchPolicy([], { type: "reimb", amount: 10 }), null);
});

test("expense chain resolves to concrete people (plan example)", () => {
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], staff, units)), ["tl", "dm"]);
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager", "branch_manager", "hr"], staff, units)), ["tl", "dm", "bm", "hr_admin"]);
  assert.deepEqual(uids(resolveSteps(["dept_manager", "hr", "finance"], staff, units)), ["dm", "hr_admin", "finance"]);
});

test("a manager's own claim never reaches themselves: it starts one level up", () => {
  const tl = { id: "tl", teamId: "t-alpha", deptId: "d-sales", branchId: "b-pune" };
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], tl, units)), ["dm"], "TL's claim: TL step escalates to dept head, no duplicate");
  const dm = { id: "dm", deptId: "d-sales", branchId: "b-pune" };
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], dm, units)), ["bm"], "dept head's claim goes to the branch head");
  const main = { id: "main", branchId: "b-hq" };
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], main, units)), ["hr_admin"], "the top of the chain falls back to HR, never self-approval");
  for (const who of [tl, dm, main, staff]) for (const kinds of Object.values(DEFAULT_STEPS))
    assert.ok(!resolveSteps(kinds, who, units).some((s) => s.uid === who.id), `${who.id} never approves own request`);
});

test("a unit head is never approved by someone below their level", () => {
  // the branch head is also a member of Sales (headed by dm) and of team Alpha (led by tl): both are junior to them
  const bm = { id: "bm", teamId: "t-alpha", deptId: "d-sales", branchId: "b-pune" };
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], bm, units)), ["main"], "branch head's claim goes to the main branch head");
  assert.deepEqual(uids(resolveSteps(["line_manager"], bm, units)), ["main"]);
  const dm = { id: "dm", teamId: "t-alpha", deptId: "d-sales", branchId: "b-pune" };
  assert.deepEqual(uids(resolveSteps(["team_lead"], dm, units)), ["bm"], "dept head in a team: the team lead below them is skipped");
  assert.deepEqual(uids(resolveSteps(["line_manager"], { ...bm, mgr: "tl" }, units)), ["tl"], "an explicit manager set by HR is always respected");
});

test("missing heads escalate upward, never downward", () => {
  const noHead = { id: "e2", deptId: "d-empty", branchId: "b-pune" };
  assert.deepEqual(uids(resolveSteps(["team_lead", "dept_manager"], noHead, units)), ["bm"], "no TL, no dept head: both escalate to branch head, asked once");
  assert.deepEqual(uids(resolveSteps(["dept_manager"], { id: "e3", teamId: "t-alpha", deptId: "d-empty", branchId: "b-pune" }, units)), ["bm"], "dept step skips past the team lead");
});

test("explicit manager (User.mgr) is the line manager", () => {
  assert.deepEqual(uids(resolveSteps(["line_manager", "hr"], { ...staff, mgr: "boss" }, units)), ["boss", "hr_admin"]);
  assert.deepEqual(uids(resolveSteps(["line_manager", "hr"], staff, units)), ["tl", "hr_admin"]);
});

test("legacy companies: an unresolved line manager keeps the old manager step", () => {
  const empty = { teams: new Map(), depts: new Map(), branches: new Map() };
  assert.deepEqual(resolveSteps(["line_manager", "hr"], { id: "x" }, empty, { legacyMgr: true }), [{ r: "mgr" }, { r: "hr", role: "hr_admin" }]);
  assert.deepEqual(resolveSteps(["line_manager", "hr"], { id: "x" }, empty), [{ r: "hr", role: "hr_admin" }], "nobody to ask: straight to HR (old behaviour)");
  assert.deepEqual(resolveSteps(["line_manager"], { id: "x" }, empty), [{ r: "hr", role: "hr_admin" }], "leave with no manager goes to HR (old behaviour)");
});

test("snapshot: later org changes don't alter stored steps", () => {
  const snaps = resolveSteps(["team_lead"], staff, units);
  units.teams.get("t-alpha").lead = "new-tl";
  assert.equal(snaps[0].uid, "tl", "the stored step still names the original approver");
  assert.equal(resolveSteps(["team_lead"], staff, units)[0].uid, "new-tl", "new requests use the new lead");
  units.teams.get("t-alpha").lead = "tl";
});

test("custom role steps and validation", () => {
  assert.deepEqual(resolveSteps(["role:0123456789abcdef01234567"], staff, units), [{ r: "role", role: "0123456789abcdef01234567" }]);
  assert.equal(isStepKind("role:0123456789abcdef01234567"), true);
  assert.equal(isStepKind("role:../../x"), false);
  assert.equal(isStepKind("ceo"), false);
});

test("delegation: dated, typed, never chained, never into your own request", () => {
  const D = [
    { fromUid: "tl", toUid: "dep", fromDate: "2026-12-01", toDate: "2026-12-31", types: ["reimb"] },
    { fromUid: "dep", toUid: "dep2", fromDate: "2026-12-01", toDate: "2026-12-31" },
  ];
  const step = { r: "team_lead", uid: "tl" };
  assert.deepEqual(personStepActor("tl", step, "e1", D, "2026-12-21", "reimb"), { ok: true });
  assert.deepEqual(personStepActor("dep", step, "e1", D, "2026-12-21", "reimb"), { ok: true, onBehalfOf: "tl" });
  assert.equal(personStepActor("dep", step, "e1", D, "2026-12-21", "leave").ok, false, "delegation limited to reimbursements");
  assert.equal(personStepActor("dep", step, "e1", D, "2027-01-01", "reimb").ok, false, "expired");
  assert.equal(personStepActor("dep2", step, "e1", D, "2026-12-21", "reimb").ok, false, "delegations don't chain");
  assert.equal(personStepActor("dep", step, "dep", D, "2026-12-21", "reimb").ok, false, "a delegate can't approve their own request");
  assert.equal(personStepActor("e1", { r: "team_lead", uid: "e1" }, "e1", D, "2026-12-21", "reimb").ok, false);
  assert.deepEqual([...actingFor("x", [{ fromUid: "x", toUid: "x", fromDate: "2026-01-01", toDate: "2026-12-31" }], "2026-06-01", "leave")], [], "self-delegation does nothing");
});

test("policy amounts: rupees for money, days for leave", () => {
  assert.equal(amountOf("reimb", { amt: 1200 }), 1200);
  assert.equal(amountOf("leave", { days: 2.5 }), 2.5);
});
