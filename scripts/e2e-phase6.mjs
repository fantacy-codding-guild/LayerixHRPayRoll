// End-to-end check of Phase 6: branch-scoped payroll and the monthly hand-off from branch HR to Finance
// (submit with the error guard, freeze, Finance confirm / return / reopen, the ledger, settled).
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:phase6          (add -- --keep to leave the test data)
//
// Sessions are minted with JWT_SECRET; `mfa: true` stands for a session opened with a two-step code.
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { enc } from "../src/lib/crypto.ts";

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
const M = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);

// ---------------- seed: two branches; branch HR and branch Finance for each, plus company-wide staff ----------------
const cid = new ObjectId();
const B = { blr: { _id: new ObjectId(), cid, name: "Bengaluru", state: "Karnataka", active: true }, del: { _id: new ObjectId(), cid, name: "Delhi", state: "Delhi", active: true } };
const S30 = { basic: 20000, hra: 8000, ta: 1600, sp: 400, pf: true, esic: false, doj: "2025-01-01", bank: "SBI", ifsc: "SBIN0000001" };
let k = 0;
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, ...o });
const emp = (name, b) => mk(name, { eid: `E0${++k}`, ...S30, acc: enc(`12345678900${k}`), uan: String(100000000000 + k), branchId: b._id, branch: b.name });
const P = {
  hr: mk("HR Admin", { role: "hr" }),
  hrB: mk("HR Bengaluru", { role: "hr", bscope: ["Bengaluru"] }),
  finB: mk("Finance Bengaluru", { role: "fin", bscope: ["Bengaluru"] }),
  finD: mk("Finance Delhi", { role: "fin", bscope: ["Delhi"] }),
  finAll: mk("Finance Head", { role: "fin" }),
  b1: emp("Bala One", B.blr), b2: emp("Bina Two", B.blr), d1: emp("Dev Delhi", B.del),
};
// orgV2 false: branch HR / Finance come from the legacy branch lists, exactly as before migration
await C("companies").insertOne({ _id: cid, name: "E2E Phase6 Co", orgV2: false, weeklyOff: [0], autoSync: false, salaryDay: 1, pfDay: 15, pfCeiling: true,
  mail: { invite: false, published: false, approvals: false } });
await C("branches").insertMany(Object.values(B));
await C("users").insertMany(Object.values(P));

// ---------------- helpers ----------------
const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u, mfa) => new SignJWT(mfa ? { tv: 0, n: n++, mfa: true } : { tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body, mfa = false) {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { cookie: `sid=${await token(u, mfa)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, ct, loc: r.headers.get("location") ?? "", j: ct.includes("json") ? await r.json().catch(() => ({})) : {} };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const slipOf = (p) => C("payslips").findOne({ uid: p._id, m: M });
const subOf = (id) => C("paysubs").findOne({ _id: new ObjectId(String(id)) });
const payOf = async (p) => C("payables").findOne({ source: "salary", sourceId: (await slipOf(p))._id });

try {
  console.log("\n[1] Branch HR works on their own branch only");
  let r = await call(P.hrB, "POST", "/api/payroll", { m: M });
  check("branch HR generates payslips for their branch only", r.status === 200 && r.j.created === 2 && !(await slipOf(P.d1)), `${r.status} ${JSON.stringify(r.j)}`);
  r = await call(P.hr, "POST", "/api/payroll", { m: M });
  check("company HR generates the rest", r.status === 200 && r.j.created === 1, JSON.stringify(r.j));
  r = await call(P.hrB, "GET", `/api/payroll?m=${M}`);
  check("branch HR's payroll list shows their 2 people, not Delhi", r.status === 200 && r.j.slips?.length === 2 && r.j.all === false && r.j.total === 2, `${r.j.slips?.length} ${r.j.total}`);
  const d1 = await slipOf(P.d1);
  r = await call(P.hrB, "PUT", `/api/payroll/${d1._id}`, { lop: 1 });
  check("branch HR cannot touch a Delhi payslip (404)", r.status === 404, `${r.status}`);
  r = await call(P.hrB, "GET", `/api/payroll/check?m=${M}`);
  check("the pre-payroll check covers their branch only", r.status === 200 && !JSON.stringify(r.j).includes(P.d1.name), JSON.stringify(r.j).slice(0, 200));
  r = await call(P.finB, "GET", `/api/payroll?m=${M}`);
  check("Finance cannot run payroll", r.status === 403, `${r.status}`);

  console.log("\n[2] With 'Finance confirms payroll' on, HR can't publish directly");
  r = await call(P.hr, "PUT", "/api/settings", { finFlow: true });
  check("HR turns on 'Finance confirms payroll'", r.status === 200 && (await C("companies").findOne({ _id: cid })).finFlow === true, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hrB, "POST", "/api/payroll/bulk", { m: M, pub: true });
  check("bulk publish is refused: use Submit to Finance", r.status === 409 && /Submit to Finance/.test(r.j.error ?? ""), `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "PUT", `/api/payroll/${d1._id}`, { pub: true });
  check("publishing one payslip is refused too", r.status === 409, `${r.status}`);

  console.log("\n[3] Submitting to Finance");
  r = await call(P.hrB, "GET", `/api/paysubs?m=${M}`);
  check("branch HR sees Bengaluru with 2 drafts, and not Delhi", r.status === 200 && r.j.units?.length === 1 && r.j.units[0].name === "Bengaluru" && r.j.units[0].draft === 2, JSON.stringify(r.j.units));
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.del._id) });
  check("branch HR cannot submit Delhi (404)", r.status === 404, `${r.status}`);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: "all" });
  check("branch HR cannot submit every branch (403)", r.status === 403, `${r.status}`);
  const b2 = await slipOf(P.b2);
  await C("payslips").updateOne({ _id: b2._id }, { $set: { net: -100 } });
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id) });
  check("the error guard runs first: negative net pay stops the submission", r.status === 400 && /Fix these/.test(r.j.error ?? ""), `${r.status} ${r.j.error ?? ""}`);
  await C("payslips").updateOne({ _id: b2._id }, { $set: { net: b2.net } });
  check("...and nothing was frozen", !(await slipOf(P.b1)).finSt);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id), note: "Bonus month" });
  let sub = r.j._id;
  const net2 = (await slipOf(P.b1)).net + b2.net;
  check("Bengaluru is submitted with its totals", r.status === 200 && r.j.st === "submitted" && r.j.n === 2 && r.j.totals?.net === net2, `${r.status} ${JSON.stringify(r.j).slice(0, 200)}`);
  check("its payslips are frozen ('with Finance')", (await slipOf(P.b1)).finSt === "submitted" && String((await slipOf(P.b1)).finRef) === sub);
  const b1 = await slipOf(P.b1);
  r = await call(P.hrB, "PUT", `/api/payroll/${b1._id}`, { lop: 2 });
  check("a frozen payslip can't be edited", r.status === 409, `${r.status}`);
  await call(P.hrB, "POST", "/api/payroll/sync", { m: M });
  check("re-sync leaves frozen payslips alone", (await slipOf(P.b1)).__v === b1.__v && (await slipOf(P.b1)).lop === b1.lop);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id) });
  check("submitting again finds nothing new", r.status === 400, `${r.status}`);

  console.log("\n[4] Finance sees only its branches");
  r = await call(P.finD, "GET", "/api/paysubs/review");
  check("Delhi Finance does not see Bengaluru's payroll", r.status === 200 && r.j.items?.length === 0, JSON.stringify(r.j).slice(0, 200));
  r = await call(P.finD, "GET", `/api/paysubs/${sub}`);
  check("...nor can it open it (404)", r.status === 404, `${r.status}`);
  r = await call(P.finD, "POST", `/api/paysubs/${sub}`, { ok: true });
  check("...nor confirm it", r.status === 403, `${r.status}`);
  r = await call(P.finB, "GET", "/api/paysubs/review?st=submitted");
  check("Bengaluru Finance has 1 waiting, and may decide", r.status === 200 && r.j.waiting === 1 && r.j.items?.[0]?.canDecide === true, JSON.stringify(r.j).slice(0, 200));
  r = await call(P.finB, "GET", `/api/paysubs/${sub}`);
  check("the submission opens with its people", r.status === 200 && r.j.rows?.length === 2 && r.j.changed === "", JSON.stringify(r.j).slice(0, 200));
  r = await call(P.finB, "GET", `/api/paysubs/${sub}/register?format=xlsx`);
  check("the register downloads behind sign-in", r.status === 200 && r.ct.includes("spreadsheet"), `${r.status} ${r.ct}`);
  r = await call(P.b1, "GET", "/api/paysubs/review");
  check("an employee sees nothing (403)", r.status === 403, `${r.status}`);
  r = await call(P.finB, "GET", `/payroll-review?id=${sub}`);
  check("the email link sends Finance to the review page", (r.status === 307 || r.status === 308) && r.loc.includes(`/hr/payroll-review?id=${sub}`), `${r.status} ${r.loc}`);

  console.log("\n[5] Return, fix, submit again");
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { ok: false });
  check("returning needs a reason", r.status === 400, `${r.status}`);
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { ok: false, why: "Bala's LOP is missing" });
  check("Finance returns it with a reason", r.status === 200 && (await subOf(sub)).st === "returned" && (await subOf(sub)).why === "Bala's LOP is missing", `${r.status} ${r.j.error ?? ""}`);
  check("the payslips unfreeze", !(await slipOf(P.b1)).finSt && !(await slipOf(P.b2)).finSt);
  r = await call(P.hrB, "PUT", `/api/payroll/${b1._id}`, { lop: 1 });
  check("HR fixes the payslip", r.status === 200 && (await slipOf(P.b1)).lop === 1, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id) });
  sub = r.j._id;
  check("and submits again", r.status === 200 && r.j.st === "submitted", `${r.status} ${r.j.error ?? ""}`);
  const real = (await slipOf(P.b1)).net;
  await C("payslips").updateOne({ _id: b1._id }, { $set: { net: real + 5000 } }); // changed underneath (outside the app)
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { ok: true });
  check("Finance can't confirm if the payslips no longer match what was sent", r.status === 409 && /no longer match/.test(r.j.error ?? ""), `${r.status} ${r.j.error ?? ""}`);
  await C("payslips").updateOne({ _id: b1._id }, { $set: { net: real } });
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { action: "withdraw" });
  check("Finance cannot withdraw HR's submission", r.status === 403, `${r.status}`);
  r = await call(P.hrB, "POST", `/api/paysubs/${sub}`, { action: "withdraw" });
  check("the branch HR who sent it withdraws it", r.status === 200 && (await subOf(sub)).st === "withdrawn" && !(await slipOf(P.b1)).finSt, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id) });
  sub = r.j._id;
  check("submitted a third time", r.status === 200, `${r.status} ${r.j.error ?? ""}`);

  console.log("\n[6] Confirming: published and in the payment queue");
  r = await call(P.hr, "POST", "/api/paysubs", { m: M, unit: String(B.del._id) });
  const subD = r.j._id;
  check("company HR submits Delhi", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "POST", `/api/paysubs/${subD}`, { ok: true });
  check("the person who submitted can't confirm it (maker-checker)", r.status === 403, `${r.status}`);
  r = await call(P.finD, "POST", `/api/paysubs/${subD}`, { ok: true });
  check("Delhi Finance confirms Delhi", r.status === 200 && (await subOf(subD)).st === "confirmed", `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { ok: true });
  const s1 = await slipOf(P.b1);
  check("Bengaluru Finance confirms Bengaluru: payslips published", r.status === 200 && s1.pub === true && s1.finSt === "confirmed", `${r.status} ${r.j.error ?? ""}`);
  check("the salaries are in the payables ledger", (await payOf(P.b1))?.status === "approved" && (await payOf(P.b2))?.status === "approved" && (await payOf(P.d1))?.status === "approved");
  r = await call(P.hrB, "PUT", `/api/payroll/${s1._id}`, { pub: false });
  check("HR can't unpublish a confirmed payslip", r.status === 409, `${r.status}`);

  console.log("\n[7] Reopening a confirmed payroll before anything is paid");
  r = await call(P.finAll, "POST", `/api/paysubs/${sub}`, { ok: false, why: "Wrong bank details for Bina" });
  check("Finance head reopens Bengaluru", r.status === 200 && (await subOf(sub)).st === "returned", `${r.status} ${r.j.error ?? ""}`);
  check("payslips back to drafts, ledger rows cancelled", !(await slipOf(P.b1)).pub && !(await slipOf(P.b1)).finSt && (await payOf(P.b1))?.status === "cancelled", `${(await payOf(P.b1))?.status}`);
  r = await call(P.hrB, "POST", "/api/paysubs", { m: M, unit: String(B.blr._id) });
  sub = r.j._id;
  r = await call(P.finB, "POST", `/api/paysubs/${sub}`, { ok: true });
  check("submitted and confirmed again", r.status === 200 && (await payOf(P.b1))?.status === "approved", `${r.status} ${r.j.error ?? ""} ${(await payOf(P.b1))?.status}`);

  console.log("\n[8] Paid: settled");
  r = await call(P.hr, "POST", "/api/payroll/bulk", { m: M, paid: true }, true);
  check("salaries are marked credited (two-step session)", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  check("both submissions are settled", (await subOf(sub)).st === "settled" && (await subOf(subD)).st === "settled", `${(await subOf(sub)).st} ${(await subOf(subD)).st}`);
  r = await call(P.finAll, "POST", `/api/paysubs/${sub}`, { ok: false, why: "too late" });
  check("a paid payroll can't be reopened", r.status === 409, `${r.status}`);
  r = await call(P.hrB, "GET", `/api/paysubs?m=${M}`);
  check("branch HR's history shows Paid", r.status === 200 && r.j.subs?.some((s) => s._id === sub && s.st === "settled"), JSON.stringify(r.j.subs?.map((s) => s.st)));
  r = await call(P.finAll, "GET", "/api/paysubs/review");
  check("Finance head sees both branches", r.status === 200 && new Set(r.j.items?.map((s) => s.unit)).size === 2, JSON.stringify(r.j.items?.map((s) => s.unit)));
} catch (e) {
  fail++;
  console.error("  ERROR", e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
