// End-to-end check of the Phase 2 acceptance criteria (approval policies, snapshot, delegation, atomic decisions, escalation).
//
//   1. start the app on the test database, mail off:  MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= CRON_SECRET=e2e-cron-secret npx next dev -p 3100
//   2. run:                                           npm run e2e:approvals          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";

const BASE = process.env.E2E_BASE ?? "http://localhost:3100";
const CRON = process.env.E2E_CRON_SECRET ?? "e2e-cron-secret";
const URI = process.env.E2E_MONGODB_URI ?? (process.env.MONGODB_URI ?? "").replace(/\/([^/?]+)(\?|$)/, "/$1_e2e$2");
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0];
if (!dbName.endsWith("_e2e")) { console.error(`Refusing: test database must end in _e2e (got "${dbName}")`); process.exit(1); }
const keep = process.argv.includes("--keep");

await mongoose.connect(URI);
const db = mongoose.connection.db;
await db.dropDatabase();
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

// ---------------- seed: a migrated company with a full chain ----------------
// Pune (main, head bm) > Sales (head dm) > Alpha (lead tl) > staff
const cid = new ObjectId(), pune = new ObjectId(), sales = new ObjectId(), alpha = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.slice(0, 6).toUpperCase(), basic: 50000, branch: "Pune", dept: "Sales", branchId: pune, deptId: sales, ...o });
const P = {
  hr: mk("HR Admin", { role: "hr", branchId: undefined, deptId: undefined }),
  bm: mk("Branch Boss"), dm: mk("Dept Head"),
  tl: mk("Team Lead", { teamId: alpha }), newTl: mk("New Lead", { teamId: alpha }),
  staff: mk("Staff One", { teamId: alpha }), staff2: mk("Staff Two", { teamId: alpha }),
  deputy: mk("Deputy"),
  legacyBoss: mk("Legacy Boss"),
};
P.legacyEmp = mk("Legacy Emp", { mgr: P.legacyBoss._id, branchId: undefined, deptId: undefined });
await C("companies").insertOne({ _id: cid, name: "E2E Approvals Co", orgV2: true, branches: ["Pune"], departments: ["Sales"], mail: { invite: false, published: false, approvals: false, escalateDays: 3 }, policy: { claimDays: 30, billAbove: 500, loanMultiple: 3, loanMonths: 24 } });
await C("users").insertMany(Object.values(P));
await C("branches").insertOne({ _id: pune, cid, name: "Pune", isMain: true, head: P.bm._id, active: true });
await C("departments").insertOne({ _id: sales, cid, name: "Sales", branchId: pune, head: P.dm._id, active: true });
await C("teams").insertOne({ _id: alpha, cid, name: "Alpha", deptId: sales, lead: P.tl._id, active: true });

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u) => new SignJWT({ tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body, headers = {}) {
  const r = await fetch(BASE + path, { method, headers: { ...(u ? { cookie: `sid=${await token(u)}` } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
let bill = 0;
const claim = (u, amt) => call(u, "POST", "/api/requests", { ty: "reimb", cat: "Travel", amt, date: today, billNo: `B-${++bill}`, note: "e2e" });
const getReq = (id) => C("reqs").findOne({ _id: new ObjectId(id) });
const approvers = (r) => r.steps.map((s) => s.un ?? s.role ?? s.r);
const decide = (u, id, decision = "approved", note = "") => call(u, "POST", "/api/approvals", { ids: [id], decision, note });
const inbox = async (u) => (await call(u, "GET", "/api/approvals")).j.items ?? [];

try {
  console.log("\n[1] HR configures approval rules");
  let r = await call(P.hr, "POST", "/api/approval-policies", { name: "Small expenses", type: "reimb", minAmount: 0, maxAmount: 5000, steps: ["team_lead", "dept_manager"] });
  check("rule: expenses up to Rs 5,000 -> TL -> dept manager", r.status === 200, JSON.stringify(r.j));
  r = await call(P.hr, "POST", "/api/approval-policies", { name: "Large expenses", type: "reimb", minAmount: 5000.01, steps: ["team_lead", "dept_manager", "branch_manager", "hr"] });
  check("rule: above Rs 5,000 -> TL -> dept -> branch -> HR", r.status === 200, JSON.stringify(r.j));
  r = await call(P.hr, "POST", "/api/approval-policies", { type: "reimb", minAmount: 4000, maxAmount: 6000, steps: ["hr"] });
  check("an overlapping amount band is refused", r.status === 409, `status ${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "POST", "/api/approval-policies", { type: "reimb", steps: ["ceo"] });
  check("an unknown step is refused", r.status === 400, `status ${r.status}`);
  r = await call(P.staff, "POST", "/api/approval-policies", { type: "loan", steps: ["hr"] });
  check("an employee can't change approval rules", r.status === 403, `status ${r.status}`);

  console.log("\n[2] Approvers are snapshotted when the request is raised");
  r = await claim(P.staff, 1000);
  const small = r.j.id;
  let q = await getReq(small);
  check("Rs 1,000 claim -> Team Lead, Dept Head", JSON.stringify(approvers(q)) === JSON.stringify(["Team Lead", "Dept Head"]), JSON.stringify(approvers(q)));
  r = await claim(P.staff, 8000);
  q = await getReq(r.j.id);
  check("Rs 8,000 claim -> Team Lead, Dept Head, Branch Boss, HR", JSON.stringify(approvers(q)) === JSON.stringify(["Team Lead", "Dept Head", "Branch Boss", "hr_admin"]), JSON.stringify(approvers(q)));
  await call(P.hr, "PUT", `/api/org/teams/${alpha}`, { name: "Alpha", deptId: String(sales), lead: String(P.newTl._id), active: true });
  q = await getReq(small);
  check("changing the team lead after submission does not change existing approvers", q.steps[0].un === "Team Lead", q.steps[0].un);
  r = await claim(P.staff2, 500);
  check("a new request goes to the new team lead", (await getReq(r.j.id)).steps[0].un === "New Lead");
  await call(P.hr, "PUT", `/api/org/teams/${alpha}`, { name: "Alpha", deptId: String(sales), lead: String(P.tl._id), active: true });

  console.log("\n[3] A manager's own claim never reaches themselves");
  r = await claim(P.tl, 1000);
  q = await getReq(r.j.id);
  check("team lead's claim starts one level up (Dept Head only)", JSON.stringify(approvers(q)) === JSON.stringify(["Dept Head"]), JSON.stringify(approvers(q)));
  r = await claim(P.dm, 1000);
  q = await getReq(r.j.id);
  check("dept head's claim goes to the branch head", JSON.stringify(approvers(q)) === JSON.stringify(["Branch Boss"]), JSON.stringify(approvers(q)));
  r = await claim(P.bm, 1000);
  q = await getReq(r.j.id);
  check("top of the chain falls back to HR, never self-approval", JSON.stringify(approvers(q)) === JSON.stringify(["hr_admin"]), JSON.stringify(approvers(q)));
  const own = r.j.id;
  r = await decide(P.bm, own);
  check("the branch head can't approve their own claim", r.j.results?.[0]?.ok === false, JSON.stringify(r.j.results));

  console.log("\n[4] Inbox and step order");
  let box = await inbox(P.tl);
  check("team lead sees the claim and can act", box.some((x) => x._id === small && x.canAct), JSON.stringify(box.map((x) => [x._id === small, x.canAct])));
  box = await inbox(P.dm);
  check("dept head sees it but can't act before the team lead", box.some((x) => x._id === small && !x.canAct));
  r = await decide(P.dm, small);
  check("dept head approving out of turn is refused", r.j.results?.[0]?.ok === false);

  console.log("\n[5] Two simultaneous approvals: one decision, one clear error");
  await C("delegations").insertOne({ cid, fromUid: P.tl._id, toUid: P.deputy._id, fromDate: today, toDate: today, types: [] });
  const [a, b] = await Promise.all([decide(P.tl, small), decide(P.deputy, small)]);
  const oks = [a, b].map((x) => x.j.results?.[0]).filter((x) => x?.ok).length;
  const errs = [a, b].map((x) => x.j.results?.[0]?.error).filter(Boolean);
  q = await getReq(small);
  check("exactly one of the two approvals succeeded", oks === 1, JSON.stringify([a.j, b.j]));
  check("the loser gets a clear message", errs.length === 1 && /already decided|can't act/.test(errs[0]), errs.join(" | "));
  check("the request moved exactly one step", q.steps[0].st === "approved" && q.steps[1].st === "pending" && q.st === "pending", JSON.stringify(q.steps.map((s) => s.st)));
  await C("delegations").deleteMany({ cid });

  console.log("\n[6] Delegation");
  r = await call(P.dm, "POST", "/api/delegations", { toUid: String(P.deputy._id), fromDate: today, toDate: today, types: ["reimb"], reason: "On leave" });
  check("dept head hands off reimbursements to a deputy", r.status === 200, JSON.stringify(r.j));
  r = await call(P.dm, "POST", "/api/delegations", { toUid: String(P.dm._id), fromDate: today, toDate: today });
  check("self-delegation is refused", r.status === 400, `status ${r.status}`);
  r = await call(P.staff, "POST", "/api/delegations", { fromUid: String(P.dm._id), toUid: String(P.staff._id), fromDate: today, toDate: today });
  check("an employee can't hand off someone else's approvals", r.status === 403, `status ${r.status}`);
  box = await inbox(P.deputy);
  check("the deputy sees the waiting claim, marked as a hand-off", box.some((x) => x._id === small && x.canAct && x.delegated), JSON.stringify(box.map((x) => ({ me: x._id === small, act: x.canAct, d: x.delegated }))));
  r = await decide(P.deputy, small);
  q = await getReq(small);
  check("the deputy approves on the dept head's behalf; the request is approved", r.j.results?.[0]?.ok && q.st === "approved" && q.steps[1].oboN === "Dept Head" && q.steps[1].bn === "Deputy", JSON.stringify({ res: r.j.results, st: q.st, step: q.steps[1] }));
  const log = await C("audits").findOne({ cid, r: small, a: "approve", sm: /on behalf of Dept Head/ });
  check("the audit log records the delegation", !!log, "no audit row mentioning 'on behalf of Dept Head'");
  await C("users").updateOne({ _id: P.deputy._id }, { $set: { teamId: alpha } });
  r = await claim(P.deputy, 1000);
  await decide(P.tl, r.j.id);
  r = await decide(P.deputy, r.j.id);
  check("a delegate can't approve their own claim through the hand-off", r.j.results?.[0]?.ok === false, JSON.stringify(r.j.results));

  console.log("\n[6b] Group-role steps respect scope");
  const blr = new ObjectId();
  await C("branches").insertOne({ _id: blr, cid, name: "Bengaluru", isMain: false, active: true });
  const blrEmp = mk("Blr Staff", { branch: "Bengaluru", dept: "", branchId: blr, deptId: undefined, teamId: undefined });
  const puneFin = mk("Pune Finance");
  await C("users").insertMany([blrEmp, puneFin]);
  const finRole = (await call(P.hr, "GET", "/api/org")).j.roles.find((x) => x.key === "finance");
  await call(P.hr, "POST", "/api/org/assignments", { uid: String(puneFin._id), roleId: finRole._id, scope: "branch", scopeId: String(pune) });
  await call(P.hr, "POST", "/api/approval-policies", { type: "loan", steps: ["finance"] });
  const loanBlr = (await call(blrEmp, "POST", "/api/requests", { ty: "loan", kind: "advance", amt: 1000, why: "e2e" })).j.id;
  const loanPune = (await call(P.staff2, "POST", "/api/requests", { ty: "loan", kind: "advance", amt: 1000, why: "e2e" })).j.id;
  box = await inbox(puneFin);
  check("Pune-scoped finance sees and can act on the Pune finance step", box.some((x) => x._id === loanPune && x.canAct), JSON.stringify(box.map((x) => x._id)));
  check("Pune-scoped finance does not see the Bengaluru request at all", !box.some((x) => x._id === loanBlr), `loanBlr=${loanBlr} ids=${JSON.stringify(box.map((x) => x._id))}`);

  console.log("\n[7] Defaults, legacy requests, escalation");
  r = await call(P.staff2, "POST", "/api/requests", { ty: "leave", c: "CL", from: today, to: today, why: "e2e" });
  q = await getReq(r.j.id);
  check("leave with no rule uses the built-in chain (line manager = team lead)", JSON.stringify(approvers(q)) === JSON.stringify(["Team Lead"]), `${r.status} ${r.j.error ?? ""} ${q && JSON.stringify(approvers(q))}`);
  const legacy = await C("reqs").insertOne({ cid, uid: P.legacyEmp._id, ty: "reimb", st: "pending", d: { cat: "Travel", amt: 100, date: today }, steps: [{ r: "mgr", st: "pending" }, { r: "hr", st: "pending" }], cm: [], createdAt: new Date(), updatedAt: new Date() });
  r = await decide(P.legacyBoss, String(legacy.insertedId));
  r = (await getReq(String(legacy.insertedId))).steps[0].st === "approved" ? await decide(P.hr, String(legacy.insertedId)) : r;
  q = await getReq(String(legacy.insertedId));
  check("a request raised before Phase 2 still flows (manager, then HR)", q.st === "approved", JSON.stringify(q.steps.map((s) => s.st)));

  r = await claim(P.staff2, 2000);
  const slow = r.j.id;
  check("HR can't jump in before the step is overdue", !(await inbox(P.hr)).find((x) => x._id === slow)?.canAct);
  r = await call(null, "POST", "/api/cron/escalate");
  check("escalation cron refuses a missing secret", r.status === 401, `status ${r.status}`);
  await C("reqs").updateOne({ _id: new ObjectId(slow) }, { $set: { createdAt: new Date(Date.now() - 5 * 86400e3), "steps.0.since": new Date(Date.now() - 5 * 86400e3) } });
  r = await call(null, "POST", "/api/cron/escalate", undefined, { authorization: `Bearer ${CRON}` });
  q = await getReq(slow);
  check("escalation cron flags the overdue step", r.status === 200 && r.j.flagged >= 1 && q.steps[0].esc === true, `${r.status} ${JSON.stringify(r.j)}`);
  r = await call(null, "POST", "/api/cron/escalate", undefined, { authorization: `Bearer ${CRON}` });
  check("a second cron run doesn't flag (or email) it again", r.j.flagged === 0, JSON.stringify(r.j));
  check("HR can now decide the overdue step", !!(await inbox(P.hr)).find((x) => x._id === slow)?.canAct);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
