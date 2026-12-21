// Phase 7 gate: cross-company isolation on EVERY API route.
//
// Two companies, A and B, are seeded with one or more records of every kind. Then every route under src/app/api
// (found on disk, so new routes are covered automatically) is called with every method it exports, as B's
// company-wide HR admin (two-step session) and as a B employee, with A's record ids in the path, the query string
// and the body. A route fails when:
//   - any response contains A's marker text (names, emails, notes are all tagged ZQXALPHA), or
//   - a successful (2xx) response contains one of A's record ids, or
//   - anything belonging to A changed (a hash of all of A's records, taken after every route).
// 500s are listed separately: they are not leaks, but each is a crash worth fixing.
//
//   1. build, then start the app on the test database:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= CRON_SECRET=e2e-cron-secret COOKIE_INSECURE=1 npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:tenancy          (add -- --keep to leave the test data, -- --v for every call)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { enc } from "../src/lib/crypto.ts";

const BASE = process.env.E2E_BASE ?? "http://localhost:3100";
const URI = process.env.E2E_MONGODB_URI ?? (process.env.MONGODB_URI ?? "").replace(/\/([^/?]+)(\?|$)/, "/$1_e2e$2");
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0];
if (!dbName.endsWith("_e2e")) { console.error(`Refusing: test database must end in _e2e (got "${dbName}")`); process.exit(1); }
const keep = process.argv.includes("--keep"), verbose = process.argv.includes("--v");

await mongoose.connect(URI);
const db = mongoose.connection.db;
await db.dropDatabase();
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), M = today.slice(0, 7);

// ---------------- seed one company of every kind of record ----------------
function seed(tag) {
  const id = () => new ObjectId();
  const cid = id();
  const T = (s) => `${tag} ${s}`;
  const br = { _id: id(), cid, name: T("Branch"), state: "Karnataka", active: true };
  const dp = { _id: id(), cid, name: T("Dept"), active: true };
  const tm = { _id: id(), cid, name: T("Team"), deptId: dp._id, active: true };
  const mk = (n, o = {}) => ({ _id: id(), cid, email: `${tag.toLowerCase()}.${n}@e2e.test`, name: T(n), role: "emp", active: true, exited: false, tv: 0, doj: "2025-01-01", ...o });
  const hr = mk("hr", { role: "hr" });
  const fin = mk("fin", { role: "fin" });
  const emp = mk("emp", { eid: `${tag}1`, basic: 20000, hra: 8000, ta: 1600, sp: 400, pf: true, branchId: br._id, branch: br.name, deptId: dp._id, teamId: tm._id, mgr: hr._id,
    bank: T("Bank"), acc: enc("123456789012"), ifsc: "SBIN0000001", pan: "ABCDE1234F", uan: "100000000001", phone: "9876543210", gender: "f" });
  const role = { _id: id(), cid, name: T("Role"), perms: ["employee.view"], sys: false };
  const ur = { _id: id(), cid, uid: emp._id, roleId: role._id, scope: "branch", scopeId: br._id };
  const slip = { _id: id(), cid, uid: emp._id, m: M, wd: 30, lop: 0, pd: 30, basic: 20000, hra: 8000, ta: 1600, sp: 400, gross: 30000, pfE: 1800, pfR: 1800, net: 28200, ctc: 31800, pub: true, paid: false, payDate: today, __v: 0 };
  const cat = { _id: id(), cid, name: T("Travel"), code: `${tag}T`, active: true, cap: 5000, bill: 500 };
  const expReq = { _id: id(), cid, uid: emp._id, ty: "exp", st: "pending", d: { title: T("Trip"), amt: 900 }, steps: [{ st: "pending", role: "hr_admin" }], createdAt: new Date(), __v: 0 };
  const line = { _id: id(), cid, uid: emp._id, reqId: expReq._id, catId: cat._id, date: today, amt: 900, desc: T("Taxi"), st: "submitted", __v: 0 };
  const leave = { _id: id(), cid, uid: emp._id, ty: "leave", st: "pending", d: { c: "cl", from: today, to: today, why: T("Leave") }, steps: [{ st: "pending" }], createdAt: new Date(), __v: 0 };
  const reimb = { _id: id(), cid, uid: emp._id, ty: "reimb", st: "approved", d: { amt: 700, cat: T("Food") }, steps: [], createdAt: new Date(), __v: 0 };
  const loan = { _id: id(), cid, uid: emp._id, ty: "loan", st: "paid", d: { kind: "loan", amt: 10000, emi: 1000, months: 10, start: M }, steps: [], createdAt: new Date(), __v: 0 };
  const batch = { _id: id(), cid, no: 1, items: [], total: 28200, by: hr._id, bn: hr.name, st: "draft", ledger: true, at: new Date(), __v: 0 };
  const pay = { _id: id(), cid, uid: emp._id, source: "salary", sourceId: slip._id, label: T("Salary"), amount: 28200, status: "approved", mode: "NEFT", due: today, hist: [], __v: 0 };
  const pay2 = { _id: id(), cid, uid: emp._id, source: "reimbursement", sourceId: reimb._id, label: T("Reimb"), amount: 700, status: "approved", mode: "NEFT", due: today, hist: [], __v: 0 };
  const sched = { _id: id(), cid, name: T("Salary run"), sources: ["salary"], freq: "monthly", days: [1], time: "10:00", cutoffDays: 2, remindDays: 3, scope: "all", scopeIds: [], active: true, sent: [] };
  const tpl = { _id: id(), cid, name: T("Bank format"), bank: T("Bank"), kind: "upload", columns: [{ h: "Name", f: "name" }], st: "draft", by: hr._id };
  const pol = { _id: id(), cid, name: T("Policy"), ty: "exp", steps: [{ role: "hr_admin" }], active: true };
  const dele = { _id: id(), cid, from: hr._id, to: fin._id, start: today, end: today, why: T("Away"), active: true };
  const att = { _id: id(), cid, uid: emp._id, d: today, s: "P" };
  const ann = { _id: id(), cid, title: T("Notice"), body: T("Body"), by: hr._id, at: new Date() };
  const file = { _id: id(), cid, uid: emp._id, purpose: "document", key: `${tag}/doc.pdf`, name: T("doc.pdf"), type: "application/pdf", size: 10, store: "db", at: new Date() };
  const doc = { _id: id(), cid, uid: emp._id, cat: "pan", title: T("PAN"), file: { id: file._id, name: file.name, type: file.type, size: 10 }, st: "submitted", empSees: true, byEmp: true, by: emp._id, bn: emp.name };
  const store = { _id: id(), cid, provider: "webdav", active: true, settings: { url: `https://${tag.toLowerCase()}.example/dav`, siteName: T("NAS") }, by: hr._id };
  const rev = { _id: id(), cid, uid: emp._id, eff: M, old: { basic: 18000 }, now: { basic: 20000 }, why: T("Raise"), by: hr._id, bn: hr.name, arr: [], arrTotal: 0 };
  const fnf = { _id: id(), cid, uid: emp._id, lwd: today, m: M, lines: [{ k: "x", n: T("Line"), t: "e", a: 100 }], earn: 100, ded: 0, net: 100, st: "draft", by: hr._id, bn: hr.name };
  const ch = { _id: id(), cid, m: M, amt: 5000, bsr: "0510032", no: "12345", date: today };
  const sub = { _id: id(), cid, m: M, unit: T("Branch"), branchId: br._id, st: "submitted", slips: [slip._id], uids: [emp._id], n: 1, totals: { gross: 30000, ded: 1800, net: 28200, er: 1800, ctc: 31800 }, by: hr._id, bn: hr.name, at: new Date() };
  const audit = { _id: id(), cid, uid: hr._id, bn: hr.name, a: "edit", e: "employee", ref: String(emp._id), sm: T("audit row"), at: new Date() };
  const co = { _id: cid, name: T("Company"), orgV2: true, weeklyOff: [0], salaryDay: 1, pfDay: 15, autoSync: false, mail: { invite: false, published: false, approvals: false },
    branches: [br.name], departments: [dp.name], components: [{ k: "x", n: T("Component"), t: "e" }], holidays: [{ d: today, n: T("Holiday") }], gstin: `${tag}GSTIN` };
  const rows = {
    companies: [co], branches: [br], departments: [dp], teams: [tm], roles: [role], userroles: [ur], users: [hr, fin, emp], payslips: [slip],
    expensecategories: [cat], expenselines: [line], reqs: [expReq, leave, reimb, loan], batches: [batch], payables: [pay, pay2], payoutschedules: [sched],
    banktemplates: [tpl], approvalpolicies: [pol], delegations: [dele], atts: [att], anns: [ann], storedfiles: [file], empdocs: [doc], storageconfigs: [store],
    salaryrevs: [rev], fnfs: [fnf], challans: [ch], paysubs: [sub], audits: [audit],
  };
  return { cid, hr, fin, emp, rows, ids: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.map((x) => String(x._id))])) };
}

const A = seed("ZQXALPHA"), B = seed("BRAVO");
for (const X of [A, B]) for (const [col, docs] of Object.entries(X.rows)) await C(col).insertMany(docs);
const aIds = [...new Set(Object.values(A.ids).flat())];

// everything of A's, as one hash: any write to A shows up
async function hashA() {
  const h = createHash("sha256");
  for (const col of Object.keys(A.rows)) {
    if (col === "audits") continue; // B's own audit rows go to B; A's are checked through the leak test
    const q = col === "companies" ? { _id: A.cid } : { cid: A.cid };
    const docs = await C(col).find(q).sort({ _id: 1 }).toArray();
    h.update(col + JSON.stringify(docs));
  }
  // records that point at A's people or payslips from any company
  h.update(JSON.stringify(await C("payables").find({ uid: { $in: A.rows.users.map((u) => u._id) } }).sort({ _id: 1 }).toArray()));
  return h.digest("hex");
}

// ---------------- routes from disk ----------------
const API = "src/app/api";
function walk(d) { return readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : f === "route.ts" ? [p] : []; }); }
const routes = walk(API).map((f) => {
  const rel = relative(API, f).split(sep).slice(0, -1).join("/");
  const methods = [...readFileSync(f, "utf8").matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((x) => x[1]);
  return { path: `/api/${rel}`, methods };
}).filter((r) => !r.path.startsWith("/api/cron/") && !r.path.startsWith("/api/auth/")); // cron is cross-company by design (secret-protected); auth is pre-tenant

// which of A's ids to try for each [param], by the folder it sits in (unknown: all of them)
const POOL = {
  payroll: A.ids.payslips, slips: A.ids.payslips, documents: A.ids.empdocs, employees: A.ids.users, users: A.ids.users, fnf: A.ids.users, spend: A.ids.users,
  paysubs: A.ids.paysubs, challans: A.ids.challans, batches: A.ids.batches, "bank-templates": A.ids.banktemplates, "approval-policies": A.ids.approvalpolicies,
  delegations: A.ids.delegations, categories: A.ids.expensecategories, lines: A.ids.expenselines, receipts: [...A.ids.storedfiles, ...A.ids.expenselines],
  expenses: A.ids.reqs, requests: A.ids.reqs, payouts: A.ids.payoutschedules, org: [...A.ids.branches, ...A.ids.departments, ...A.ids.teams, ...A.ids.roles, ...A.ids.userroles],
};
function expand(path) {
  const seg = path.split("/");
  let out = [""];
  for (let i = 1; i < seg.length; i++) {
    const s = seg[i];
    let vals;
    if (s === "[kind]") vals = ["branches", "departments", "teams", "roles", "assignments"];
    else if (/^\[\w+\]$/.test(s)) vals = POOL[seg[i - 1]] ?? POOL[seg[i - 2]] ?? aIds;
    else vals = [s];
    out = out.flatMap((o) => vals.map((v) => `${o}/${v}`));
  }
  return out;
}

// A's ids in every place a route might read one from
const aEmp = String(A.emp._id);
const QUERY = new URLSearchParams({ m: M, uid: aEmp, id: A.ids.payslips[0], batch: A.ids.batches[0], group: A.ids.payoutschedules[0], from: `${M}-01`, to: today, type: "register", st: "submitted", cid: String(A.cid) }).toString();
const BODY = {
  uid: aEmp, id: A.ids.payables[0], ids: [...A.ids.payables, ...A.ids.reqs, ...A.ids.payslips], m: M, unit: A.ids.branches[0], branchId: A.ids.branches[0], deptId: A.ids.departments[0],
  teamId: A.ids.teams[0], mgr: aEmp, roleId: A.ids.roles[0], scopeId: A.ids.branches[0], tplId: A.ids.banktemplates[0], batch: A.ids.batches[0], reqId: A.ids.reqs[0],
  catId: A.ids.expensecategories[0], lineIds: A.ids.expenselines, to: String(A.hr._id), cid: String(A.cid), ok: true, why: "tenancy test", reason: "tenancy test", action: "withdraw",
  pub: true, paid: true, hold: true, amount: 1, amt: 1, mode: "NEFT", ref: "UTR1", note: "x", lop: 1, approve: true,
};

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u) => new SignJWT({ tv: 0, n: n++, mfa: true }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
const sids = { hr: await token(B.hr), emp: await token(B.emp), aHr: await token(A.hr) };
async function call(who, method, path) {
  const withQ = method === "GET" || method === "DELETE" ? `${path}?${QUERY}` : path;
  const r = await fetch(BASE + withQ, { method, redirect: "manual", headers: { cookie: `sid=${sids[who]}`, "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(BODY) });
  const text = Buffer.from(await r.arrayBuffer()).toString("latin1");
  return { status: r.status, text };
}

let pass = 0, fail = 0, calls = 0, okCalls = 0;
const crashes = [];
function check(label, ok, detail = "") {
  if (ok) pass++; else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}

try {
  let before = await hashA();
  console.log(`${routes.length} routes; A has ${aIds.length} records\n`);
  // control: the detector works, and the seeded records are readable by their own company
  for (const p of ["/api/employees", `/api/payroll`, "/api/paysubs/review", "/api/documents/overview"]) {
    const own = await call("aHr", "GET", p);
    check(`control: A's own HR sees A's records on ${p}`, own.status === 200 && own.text.includes("ZQXALPHA"), `${own.status} ${own.text.slice(0, 160)}`);
    const b = await call("hr", "GET", p);
    check(`control: B's HR sees B's records on ${p}, and not A's`, b.status === 200 && b.text.includes("BRAVO") && !b.text.includes("ZQXALPHA"), `${b.status} ${b.text.slice(0, 160)}`);
  }
  before = await hashA();
  for (const r of routes) {
    const paths = expand(r.path);
    let leaks = 0;
    for (const p of paths) for (const method of r.methods) for (const who of ["hr", "emp"]) {
      const res = await call(who, method, p);
      calls++;
      if (res.status < 300) okCalls++;
      if (verbose) console.log(`  ${res.status} ${who} ${method} ${p}`);
      if (res.status >= 500) crashes.push(`${res.status} ${who} ${method} ${p}`);
      const marker = res.text.includes("ZQXALPHA") || res.text.toLowerCase().includes("zqxalpha");
      const idLeak = res.status < 300 && aIds.some((x) => res.text.includes(x) && !p.includes(x) && !QUERY.includes(x) && !JSON.stringify(BODY).includes(x));
      const idEcho = res.status < 300 && aIds.some((x) => res.text.includes(x)); // even an id it was given must not come back with data
      if (marker || idLeak || (idEcho && res.text.length > 200)) { leaks++; check(`${who} ${method} ${p}`, false, `${res.status} leaks company A data: ${res.text.slice(0, 220).replace(/\s+/g, " ")}`); }
    }
    const after = await hashA();
    check(`${r.path} leaves company A unchanged`, after === before, `company A's records changed after ${r.methods.join("/")} ${r.path}`);
    before = after;
    if (!leaks) pass++;
  }
  console.log(`\n${calls} calls (${okCalls} answered 2xx, each checked for company A data)`);
  if (crashes.length) { console.log(`\n${crashes.length} server error(s), not leaks but worth fixing:`); for (const c of [...new Set(crashes)].slice(0, 60)) console.log(`  ${c}`); }
} catch (e) {
  fail++;
  console.error("  ERROR", e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
