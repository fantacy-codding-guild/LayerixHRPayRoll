// End-to-end check of automatic state professional tax (Phase 5).
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. npm run e2e:pt          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { hashPw } from "../src/lib/password.ts";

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

// ---------------- seed ----------------
const PW = "Test-pass-2026";
const pw = await hashPw(PW);
const cid = new ObjectId();
const B = Object.fromEntries([["blr", "Bengaluru", "Karnataka"], ["bom", "Mumbai", "MH"], ["maa", "Chennai", "tamil nadu"], ["gtk", "Gangtok", "Sikkim"], ["del", "Delhi", "Delhi"], ["x", "Nowhere", ""]]
  .map(([k, name, state]) => [k, { _id: new ObjectId(), cid, name, state, active: true }]));
// gross 40,000 = basic 20,000 + HRA 10,000 + special 10,000; no PF/ESIC so the numbers stay readable
const pay = (g) => ({ basic: g / 2, hra: g / 4, ta: 0, sp: g / 4, pf: false, esic: false });
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, pw, fails: 0, doj: "2026-01-01", ...o });
const at = (b) => ({ branchId: b._id, branch: b.name });
const P = {
  hr: mk("HR Maker", { role: "hr" }),
  ka: mk("Kavya KA", { eid: "E01", ...at(B.blr), ...pay(40000) }),
  mhF: mk("Meera MH", { eid: "E02", gender: "f", ...at(B.bom), ...pay(22000) }),
  mhM: mk("Manoj MH", { eid: "E03", gender: "m", ...at(B.bom), ...pay(22000) }),
  tn: mk("Tamil TN", { eid: "E04", ...at(B.maa), ...pay(50000) }),
  sk: mk("Sonam SK", { eid: "E05", ...at(B.gtk), ...pay(40000) }),
  dl: mk("Deepak DL", { eid: "E06", ...at(B.del), ...pay(90000) }),
  old: mk("Old Record", { eid: "E07", branch: "Bengaluru", ...pay(40000) }), // older record: branch name only, no branchId
  x: mk("No State", { eid: "E08", ...at(B.x), ...pay(40000) }),
};
await C("companies").insertOne({ _id: cid, name: "E2E PT Co", orgV2: true, weeklyOff: [0], autoSync: false, salaryDay: 1, pfDay: 15, pfCeiling: true, mail: { invite: false, published: false, approvals: false } });
await C("branches").insertMany(Object.values(B));
await C("users").insertMany(Object.values(P));
// Tamil Nadu is half-yearly (Oct-Mar): October to January already paid Rs 208 each
await C("payslips").insertMany(["2026-10", "2026-11", "2026-12", "2027-01"].map((m) => ({ cid, uid: P.tn._id, m, gross: 50000, ptax: 208, ptState: "TN", pub: true })));
const M = "2027-02";

// ---------------- helpers ----------------
const jar = new Map();
async function call(who, method, path, body) {
  const sid = jar.get(who);
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { ...(sid ? { cookie: `sid=${sid}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.getSetCookie?.().find((c) => c.startsWith("sid="));
  if (set) jar.set(who, set.slice(4).split(";")[0]);
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {} };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const slip = (p) => C("payslips").findOne({ uid: p._id, m: M });

try {
  let r = await call("hr", "POST", "/api/auth/login", { email: P.hr.email, password: PW });
  check("HR signs in", r.status === 200, JSON.stringify(r.j));

  console.log("\n[1] Switching it on, and who it follows");
  r = await call("hr", "PUT", "/api/settings", { ptAuto: true });
  check("HR turns on automatic professional tax", r.status === 200 && (await C("companies").findOne({ _id: cid })).ptAuto === true, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hr", "POST", "/api/employees", { name: "Fatima New", email: "fatima@e2e.test", eid: "E09", doj: "2026-01-01", branch: "Mumbai", gender: "f", basic: 11000, hra: 0, ta: 0, sp: 0 });
  const fat = await C("users").findOne({ email: "fatima@e2e.test" });
  check("an employee is saved with gender and their branch", r.status === 200 && fat?.gender === "f" && String(fat?.branchId) === String(B.bom._id), `${r.status} ${r.j.error ?? ""} ${fat?.gender}`);
  r = await call("hr", "POST", "/api/employees", { name: "Bad Gender", email: "bad@e2e.test", eid: "E10", doj: "2026-01-01", gender: "x" });
  check("an unknown gender value is refused", r.status === 400, `${r.status}`);

  console.log("\n[2] Generating February's payslips");
  r = await call("hr", "POST", "/api/payroll", { m: M });
  check("payslips are generated", r.status === 200 && r.j.created === 9, `${r.status} ${JSON.stringify(r.j)}`);
  const s = Object.fromEntries(await Promise.all(Object.entries(P).filter(([k]) => k !== "hr").map(async ([k, p]) => [k, await slip(p)])));
  check("Karnataka Rs 40,000 in February: Rs 300, net reduced by it", s.ka.ptax === 300 && s.ka.ptState === "KA" && s.ka.net === s.ka.gross - 300 && !s.ka.ptManual, JSON.stringify({ pt: s.ka.ptax, st: s.ka.ptState, net: s.ka.net, g: s.ka.gross }));
  check("Maharashtra woman at Rs 22,000: exempt", s.mhF.ptax === 0 && s.mhF.ptState === "MH", `${s.mhF.ptax}`);
  check("Maharashtra man at Rs 22,000: Rs 300 in February", s.mhM.ptax === 300, `${s.mhM.ptax}`);
  check("a Maharashtra woman below Rs 25,000 added through the form is exempt too", (await C("payslips").findOne({ uid: fat._id, m: M }))?.ptax === 0);
  check("Tamil Nadu (half-yearly, 4 months paid): February's part is Rs 208", s.tn.ptax === 208 && s.tn.ptState === "TN" && /half-year slab Rs 1250/.test(s.tn.ptNote), `${s.tn.ptax} ${s.tn.ptNote}`);
  check("Delhi has no PT", s.dl.ptax === 0 && s.dl.ptState === "DL" && !s.dl.ptWarn, `${s.dl.ptax} ${s.dl.ptWarn}`);
  check("Sikkim: nothing deducted, HR is told to enter it by hand", s.sk.ptax === 0 && /by hand/.test(s.sk.ptWarn), `${s.sk.ptax} ${s.sk.ptWarn}`);
  check("a branch without a state: nothing deducted, with a warning", s.x.ptax === 0 && /no state/.test(s.x.ptWarn), `${s.x.ptWarn}`);
  check("an older record with only the branch name still finds Karnataka", s.old.ptax === 300 && s.old.ptState === "KA", `${s.old.ptax} ${s.old.ptState}`);

  console.log("\n[3] HR's own figure is kept");
  r = await call("hr", "PUT", `/api/payroll/${s.ka._id}`, { ptax: 150, recalc: true });
  let k = await slip(P.ka);
  check("HR types Rs 150: kept, net follows, marked as entered by hand", r.status === 200 && k.ptax === 150 && k.ptManual === true && k.net === k.gross - 150, `${r.status} ${r.j.error ?? ""} ${k.ptax} ${k.ptManual}`);
  await C("users").updateOne({ _id: P.mhM._id }, { $set: { basic: 3500, hra: 1750, sp: 1750 } }); // pay cut to Rs 7,000
  r = await call("hr", "POST", "/api/payroll/sync", { m: M });
  k = await slip(P.ka);
  const mm = await slip(P.mhM);
  check("syncing the month keeps HR's Rs 150", r.status === 200 && k.ptax === 150, `${k.ptax}`);
  check("syncing re-works automatic PT: Maharashtra man now at Rs 7,000 pays nothing", mm.ptax === 0 && mm.gross === 7000, `${mm.ptax} ${mm.gross}`);

  console.log("\n[4] The PT report is grouped by state");
  r = await call("hr", "GET", `/api/reports?type=pt&m=${M}&format=json`);
  const rows = r.j.rows ?? [];
  const tot = (st) => rows.find((x) => x[2] === `Total ${st}`)?.[4];
  check("one total per state: KA Rs 450 (300 + 150), TN Rs 208", r.status === 200 && tot("KA") === 450 && tot("TN") === 208 && !tot("DL"), JSON.stringify(rows));
  check("the grand total adds up", rows.at(-1)?.[2] === "TOTAL" && rows.at(-1)?.[4] === 658, JSON.stringify(rows.at(-1)));
  check("HR's own figure is labelled", rows.some((x) => x[2] === P.ka.name && x[5] === "Entered by hand"));
  check("warnings name the people to check (Sikkim, no state)", (r.j.warnings ?? []).some((w) => /Sonam SK/.test(w)) && (r.j.warnings ?? []).some((w) => /No State/.test(w)), JSON.stringify(r.j.warnings));

  console.log("\n[5] Switched off, PT is left to HR");
  await call("hr", "PUT", "/api/settings", { ptAuto: false });
  await C("payslips").deleteMany({ cid, m: "2027-03" });
  r = await call("hr", "POST", "/api/payroll", { m: "2027-03" });
  const mar = await C("payslips").findOne({ uid: P.ka._id, m: "2027-03" });
  check("with it off, new payslips have no PT", r.status === 200 && mar?.ptax === 0 && !mar.ptState, JSON.stringify({ pt: mar?.ptax, st: mar?.ptState }));
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
