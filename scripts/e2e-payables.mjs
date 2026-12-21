// End-to-end check of Phase 4a: the payables ledger.
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. npm run e2e:payables          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
// Sessions are minted with JWT_SECRET; `mfa: true` stands for a session opened with a two-step code
// (the real two-step sign-in is covered by e2e:phase0).
import mongoose from "mongoose";
import ExcelJS from "exceljs";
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
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);

// ---------------- seed: a company on the original (pre-organisation) access model ----------------
const cid = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.slice(0, 6).toUpperCase(), basic: 50000, ...o });
const P = {
  hr: mk("HR Maker", { role: "hr" }),
  fin: mk("Fin Checker", { role: "fin" }),
  md: mk("Owner MD", { role: "md" }),
  a: mk("Staff Alpha", { bank: "SBI", acc: enc("123456789012"), ifsc: "SBIN0000001" }),
  b: mk("Staff Beta", { bank: "HDFC", acc: enc("998877665544"), ifsc: "HDFC0000001" }),
  c: mk("Staff Gamma"),
  far: mk("Delhi Finance", { role: "fin", bscope: ["Delhi"] }), // finance for another branch only
};
await C("companies").insertOne({ _id: cid, name: "E2E Payables Co", weeklyOff: [0], salaryDay: 1, mail: { invite: false, published: false, approvals: false }, policy: { claimDays: 30, billAbove: 500, loanMultiple: 3, loanMonths: 24 } });
await C("users").insertMany(Object.values(P));
const slip = (u, net) => ({ _id: new ObjectId(), cid, uid: u._id, m: month, wd: 26, lop: 0, cl: 0, ml: 0, basic: net, gross: net, net, payDate: today, paid: false, pub: false, __v: 0 });
const S = { a: slip(P.a, 40000), b: slip(P.b, 30000) };
await C("payslips").insertMany(Object.values(S));
// records from before the ledger: one item in an old unpaid batch, one already paid
const oldBatch = { _id: new ObjectId(), cid, no: 1, items: [], total: 700, by: P.hr._id, bn: "HR Maker", st: "sent", at: new Date() };
const oldIn = { _id: new ObjectId(), cid, uid: P.c._id, ty: "reimb", st: "approved", d: { amt: 700, cat: "Travel" }, steps: [], pay: { batch: oldBatch._id }, createdAt: new Date(), __v: 0 };
const oldPaid = { _id: new ObjectId(), cid, uid: P.c._id, ty: "reimb", st: "paid", d: { amt: 250, cat: "Food" }, steps: [], pay: { ref: "OLDREF1", on: "2026-01-10" }, createdAt: new Date(), __v: 0 };
oldBatch.items = [oldIn._id];
await C("batches").insertOne(oldBatch);
await C("reqs").insertMany([oldIn, oldPaid]);

// ---------------- helpers ----------------
const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u, mfa) => new SignJWT(mfa ? { tv: 0, n: n++, mfa: true } : { tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body, mfa = false) {
  const r = await fetch(BASE + path, { method, headers: { ...(u ? { cookie: `sid=${await token(u, mfa)}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {}, buf: ct.includes("json") ? null : Buffer.from(await r.arrayBuffer()) };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const payOf = (sourceId) => C("payables").findOne({ sourceId: new ObjectId(String(sourceId)) });
const idOf = async (sourceId) => String((await payOf(sourceId))._id);
/** Approve a request through every step with whoever the inbox says can act. */
async function approveFully(id) {
  for (let i = 0; i < 5; i++) {
    const q = await C("reqs").findOne({ _id: new ObjectId(id) });
    if (q.st !== "pending") return q;
    let moved = false;
    for (const u of [P.hr, P.md, P.fin]) {
      const r = await call(u, "POST", "/api/approvals", { ids: [id], decision: "approved", note: "ok" });
      if (r.status === 200 && r.j.results?.[0]?.ok) { moved = true; break; }
    }
    if (!moved) break;
  }
  return C("reqs").findOne({ _id: new ObjectId(id) });
}

try {
  console.log("\n[1] Records from before the ledger are brought in");
  let r = await call(P.md, "GET", "/api/payables");
  check("the MD can view payments", r.status === 200 && r.j.can?.view === true && r.j.can?.prepare === false, `${r.status} ${JSON.stringify(r.j.can ?? r.j.error)}`);
  let p = await payOf(oldIn._id);
  check("an item in an old unpaid batch shows as in that batch", p?.status === "batched" && String(p.batchId) === String(oldBatch._id), JSON.stringify(p));
  p = await payOf(oldPaid._id);
  check("an item already paid shows as paid with its reference", p?.status === "paid" && p.utr === "OLDREF1", JSON.stringify(p));
  r = await call(P.c, "GET", "/api/payables");
  check("an employee without payment rights can't see the ledger", r.status === 403, `${r.status}`);

  console.log("\n[2] Approved items enter the ledger at once, at the approved amount");
  r = await call(P.a, "POST", "/api/requests", { ty: "reimb", cat: "Travel", amt: 1200, date: today, billNo: "PB-1", note: "e2e" });
  const reimbId = r.j.id;
  let q = await approveFully(reimbId);
  p = await payOf(reimbId);
  check("a reimbursement approved through its steps becomes an approved payable", q.st === "approved" && p?.status === "approved" && p.amount === 1200 && p.source === "reimbursement", JSON.stringify({ st: q.st, p }));
  check("its history records the approval", p?.hist?.[0]?.st === "approved" && /approved/i.test(p.hist[0].note), JSON.stringify(p?.hist));
  r = await call(P.b, "POST", "/api/requests", { ty: "loan", kind: "advance", amt: 3000, months: 3, why: "e2e" });
  const loanId = r.j.id;
  q = await approveFully(loanId);
  p = await payOf(loanId);
  check("an approved loan becomes a payable", q?.st === "approved" && p?.source === "loan" && p.amount === 3000, `${r.status} ${r.j.error ?? ""} ${JSON.stringify(p)}`);
  r = await call(P.hr, "POST", "/api/approvals", { ids: [reimbId], decision: "approved", note: "again" });
  check("approving again doesn't make a second payable", (await C("payables").countDocuments({ sourceId: new ObjectId(reimbId) })) === 1);

  console.log("\n[3] Salary joins the ledger when the payslip is published");
  r = await call(P.hr, "PUT", `/api/payroll/${S.a._id}`, { pub: true });
  p = await payOf(S.a._id);
  check("publishing a payslip adds the net pay as a salary payable", r.status === 200 && p?.source === "salary" && p.amount === 40000 && p.status === "approved" && p.month === month, `${r.status} ${r.j.error ?? ""} ${JSON.stringify(p)}`);
  await call(P.hr, "PUT", `/api/payroll/${S.a._id}`, { pub: false });
  check("unpublishing it cancels the payable", (await payOf(S.a._id)).status === "cancelled");
  await call(P.hr, "PUT", `/api/payroll/${S.a._id}`, { pub: true });
  check("publishing again brings it back, still one row", (await payOf(S.a._id)).status === "approved" && (await C("payables").countDocuments({ sourceId: S.a._id })) === 1);

  console.log("\n[4] Hold, and who may prepare");
  const ids = { reimb: await idOf(reimbId), loan: await idOf(loanId), salA: await idOf(S.a._id) };
  r = await call(P.hr, "POST", "/api/payables/hold", { ids: [ids.reimb], hold: true, reason: "" });
  check("holding needs a reason", r.status === 400, `${r.status}`);
  r = await call(P.hr, "POST", "/api/payables/hold", { ids: [ids.reimb], hold: true, reason: "Bill being checked" });
  check("HR holds a payment with a reason", r.status === 200 && (await payOf(reimbId)).status === "held", `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "POST", "/api/batches", { ids: [ids.reimb] });
  check("a held payment can't be batched", r.status === 409, `${r.status}`);
  r = await call(P.hr, "POST", "/api/payables/hold", { ids: [ids.reimb], hold: false, reason: "" });
  check("taking it off hold returns it to the queue", r.status === 200 && (await payOf(reimbId)).status === "approved");
  r = await call(P.md, "POST", "/api/batches", { ids: [ids.reimb] });
  check("the MD (view only) can't prepare a batch", r.status === 403, `${r.status}`);
  const own = await C("payables").insertOne({ cid, uid: P.hr._id, source: "reimbursement", sourceId: new ObjectId(), amount: 50, label: "HR's own claim", status: "approved", hist: [], __v: 0 });
  r = await call(P.hr, "POST", "/api/batches", { ids: [String(own.insertedId)] });
  check("nobody can batch their own payment", r.status === 403, `${r.status} ${r.j.error ?? ""}`);

  console.log("\n[5] Prepare (maker) and release (checker)");
  r = await call(P.hr, "POST", "/api/batches", { ids: [ids.reimb, ids.loan, ids.salA], mode: "IMPS" });
  const batchId = r.j.id;
  check("HR prepares a batch of three", r.status === 200 && r.j.n === 3 && r.j.total === 44200, `${r.status} ${JSON.stringify(r.j)}`);
  let rows = await C("payables").find({ batchId: new ObjectId(batchId) }).toArray();
  check("each line is batched, with the mode and a line reference", rows.length === 3 && rows.every((x) => x.status === "batched" && x.mode === "IMPS" && /^B\d+-\d{3}$/.test(x.lineRef)), JSON.stringify(rows.map((x) => [x.status, x.lineRef])));
  r = await call(P.fin, "POST", "/api/batches", { ids: [ids.reimb] });
  check("the same payment can't join a second batch", r.status === 409, `${r.status}`);
  r = await call(P.hr, "PUT", `/api/payroll/${S.a._id}`, { pub: false });
  check("a payslip whose salary is in a batch can't be unpublished", r.status === 409 && /batch/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/file`, {}, true);
  check("no bank file before the batch is released", r.status === 409 && /Release/.test(r.j.error), `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "POST", `/api/batches/${batchId}/release`, undefined, true);
  check("the preparer can't release their own batch", r.status === 403 && /maker-checker/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/release`);
  check("releasing needs two-step login", r.status === 403 && /two-step/i.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/release`, undefined, true);
  rows = await C("payables").find({ batchId: new ObjectId(batchId) }).toArray();
  check("finance, with two-step login, releases it", r.status === 200 && rows.every((x) => x.status === "released"), `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "POST", `/api/batches/${batchId}/cancel`, { reason: "too late" });
  check("a released batch can't be cancelled", r.status === 400, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/file`, {});
  check("the bank file needs two-step login", r.status === 403, `${r.status}`);
  r = await call(P.c, "POST", `/api/batches/${batchId}/file`, {}, true);
  check("an employee can't download it", r.status === 403 || r.status === 404, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/file`, {}, true); // a 5-minute link, then the file
  r = await call(P.fin, "GET", r.j.url, undefined, true);
  let acc = "";
  if (r.buf) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.buf); wb.worksheets[0].eachRow((row) => { if (String(row.getCell(2).value) === "Staff Alpha") acc = String(row.getCell(8).value); }); }
  check("finance downloads it with the real account number", r.status === 200 && acc === "123456789012", `${r.status} acc=${acc}`);
  check("the download is in the audit log", !!(await C("audits").findOne({ a: "download", sm: /Bank file/ })));

  console.log("\n[6] Recording the bank's result");
  const failedBody = { ref: "UTR778899", on: today, reason: "Checked the bank statement", failed: [{ id: ids.loan, reason: "Account closed" }] };
  r = await call(P.hr, "POST", `/api/batches/${batchId}/paid`, failedBody, true);
  check("the preparer can't record the result", r.status === 403, `${r.status}`);
  r = await call(P.c, "POST", `/api/batches/${batchId}/paid`, failedBody, true);
  check("an employee without payment rights can't record the result, even with two-step login", r.status === 403, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.md, "POST", `/api/batches/${batchId}/paid`, failedBody, true);
  check("the MD (view only) can't record the result", r.status === 403, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/paid`, { ...failedBody, reason: "" }, true);
  check("a hand-entered result needs a reason", r.status === 400, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${batchId}/paid`, failedBody, true);
  check("finance records 2 paid and 1 failed", r.status === 200 && r.j.paid === 2 && r.j.failed === 1, `${r.status} ${JSON.stringify(r.j)}`);
  q = await C("reqs").findOne({ _id: new ObjectId(reimbId) });
  check("the reimbursement is paid with the bank reference", q.st === "paid" && q.pay.ref === "UTR778899" && (await payOf(reimbId)).status === "paid", JSON.stringify(q.pay));
  const sa = await C("payslips").findOne({ _id: S.a._id });
  check("the payslip is now credited: derived from the ledger", sa.paid === true && sa.payDate === today, JSON.stringify({ paid: sa.paid, d: sa.payDate }));
  p = await payOf(loanId);
  q = await C("reqs").findOne({ _id: new ObjectId(loanId) });
  check("the failed line is back in the queue with its reason, out of the batch", p.status === "approved" && p.failReason === "Account closed" && !p.batchId && q.st === "approved", JSON.stringify(p));
  check("its history shows the failure", p.hist.some((h) => h.st === "failed" && /Account closed/.test(h.note)));
  const bt = await C("batches").findOne({ _id: new ObjectId(batchId) });
  check("the batch is settled with counts and the paid total", bt.st === "paid" && bt.paidN === 2 && bt.failN === 1 && bt.paidTotal === 41200, JSON.stringify({ st: bt.st, n: bt.paidN, f: bt.failN, t: bt.paidTotal }));
  r = await call(P.fin, "POST", `/api/batches/${batchId}/paid`, failedBody, true);
  check("recording it twice is refused", r.status === 400, `${r.status}`);

  console.log("\n[7] Paid lines can never be batched again; failed ones can");
  r = await call(P.hr, "POST", "/api/batches", { ids: [ids.reimb] });
  check("a paid payment can't be batched again, even through the API", r.status === 409, `${r.status}`);
  r = await call(P.hr, "POST", "/api/batches", { ids: [ids.loan] });
  const b2 = r.j.id;
  check("the failed loan joins a new batch", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.c, "POST", `/api/batches/${b2}/cancel`, { reason: "Not mine to cancel" });
  check("an employee without payment rights can't cancel a batch", r.status === 403 && (await C("batches").findOne({ _id: new ObjectId(b2) })).st === "prepared", `${r.status}`);
  r = await call(P.hr, "POST", `/api/batches/${b2}/cancel`, { reason: "Wrong mode" });
  check("a prepared batch can be cancelled, and its payments return to the queue", r.status === 200 && (await payOf(loanId)).status === "approved" && (await C("batches").findOne({ _id: new ObjectId(b2) })).st === "cancelled", `${r.status}`);

  console.log("\n[8] Salary credited by hand follows the ledger");
  await call(P.hr, "PUT", `/api/payroll/${S.b._id}`, { pub: true });
  r = await call(P.hr, "PUT", `/api/payroll/${S.b._id}`, { paid: true }, true);
  p = await payOf(S.b._id);
  check("marking a payslip credited in payroll marks its payable paid, noting it was outside a batch", r.status === 200 && p.status === "paid" && /outside a batch/.test(p.hist.at(-1).note), `${r.status} ${r.j.error ?? ""} ${p?.status}`);
  await call(P.hr, "PUT", `/api/payroll/${S.b._id}`, { paid: false }, true);
  check("unmarking it puts the payable back in the queue", (await payOf(S.b._id)).status === "approved");
  await call(P.hr, "PUT", `/api/payroll/${S.a._id}`, { paid: false }, true);
  check("a salary paid through a batch stays paid (the ledger wins)", (await C("payslips").findOne({ _id: S.a._id })).paid === true && (await payOf(S.a._id)).status === "paid");

  console.log("\n[9] A batch made before the ledger can still be settled");
  r = await call(P.fin, "POST", `/api/batches/${oldBatch._id}/paid`, { ref: "OLDUTR22" }, true);
  q = await C("reqs").findOne({ _id: oldIn._id });
  p = await payOf(oldIn._id);
  check("finance settles the old batch; the item and its payable are paid", r.status === 200 && q.st === "paid" && p.status === "paid" && p.utr === "OLDUTR22", `${r.status} ${r.j.error ?? ""} ${p?.status}`);

  console.log("\n[10] Claims are never paid inside salary; paid and pending are kept apart");
  r = await call(P.hr, "PUT", "/api/settings", { components: [{ k: "trv_reimb", n: "Travel reimbursement", t: "e" }] });
  check("a pay component named like a reimbursement is refused", r.status === 400 && /paid separately/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.hr, "PUT", "/api/settings", { components: [{ k: "conv", n: "Conveyance allowance", t: "e" }, { k: "rec", n: "Excess claim recovered", t: "d" }] });
  check("a real allowance, and a deduction that mentions a claim, are fine", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  const sc = { _id: new ObjectId(), cid, uid: P.c._id, m: month, wd: 26, lop: 0, cl: 0, ml: 0, basic: 20000, gross: 20000, net: 20000, payDate: today, paid: false, pub: false, __v: 0, ex: [] };
  await C("payslips").insertOne(sc);
  r = await call(P.hr, "PUT", `/api/payroll/${sc._id}`, { ex: [{ n: "Expense claim", t: "e", a: 1200 }] });
  check("typing a claim onto a payslip as an earning is refused", r.status === 400 && /paid separately/.test(r.j.error), `${r.status} ${r.j.error}`);
  await C("payslips").updateOne({ _id: sc._id }, { $set: { ex: [{ n: "Expense claim", t: "e", a: 1200 }] } }); // an old payslip that already has one
  r = await call(P.hr, "PUT", `/api/payroll/${sc._id}`, { pub: true });
  check("...and a payslip that already carries one can't be published", r.status === 400 && !(await payOf(sc._id)), `${r.status}`);
  r = await call(P.hr, "POST", "/api/payroll/bulk", { m: month, pub: true });
  check("...nor published with the whole month", r.status === 400 && (await C("payslips").findOne({ _id: sc._id })).pub !== true, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "GET", "/api/payables");
  const pa = r.j.people?.find((x) => x.uid === String(P.a._id));
  check("per person, salary and claims are separate totals (Alpha: salary paid 40,000; claims paid 1,200)", pa?.salary.paid === 40000 && pa?.claims.paid === 1200 && pa?.salary.pending === 0, JSON.stringify(pa));
  const pb = r.j.people?.find((x) => x.uid === String(P.b._id));
  check("Beta: loan pending 3,000 kept apart from salary pending 30,000", pb?.claims.pending === 3000 && pb?.salary.pending === 30000, JSON.stringify(pb));
  r = await call(P.a, "GET", "/api/payables/mine");
  check("an employee sees their own salary and claims apart, paid and pending apart", r.status === 200 && r.j.split.salary.paid === 40000 && r.j.split.claims.paid === 1200 && r.j.recent.every((x) => !("acc" in x)), JSON.stringify(r.j.split));
  r = await call(P.c, "GET", "/api/payables/mine");
  check("...and only their own", r.status === 200 && r.j.recent.every((x) => x.label !== "Salary " && !/Staff Alpha/.test(JSON.stringify(x))) && r.j.split.salary.paid === 0, JSON.stringify(r.j.split));

  console.log("\n[11] Reach and own payments");
  r = await call(P.far, "GET", "/api/payables");
  check("finance for another branch sees no payments and no batches of this one", r.status === 200 && r.j.items.length === 0 && r.j.batches.length === 0, `${r.status} items=${r.j.items?.length} batches=${r.j.batches?.length}`);
  r = await call(P.far, "GET", "/api/batches");
  check("...the batch list too", r.status === 200 && r.j.items.length === 0, `${r.status} ${r.j.items?.length}`);
  // a batch whose out-of-reach line failed (batchId cleared) must stay hidden: visibility follows the batch's own item list
  const delhi = mk("Delhi Staff", { branch: "Delhi" });
  await C("users").insertOne(delhi);
  const mixedId = new ObjectId();
  // only the Delhi line still points at the batch; Alpha's line in it has since left (as a failed line does)
  const dPay = await C("payables").insertOne({ cid, uid: delhi._id, source: "reimbursement", sourceId: new ObjectId(), amount: 900, label: "Delhi claim", status: "paid", batchId: mixedId, hist: [], __v: 0 });
  const mixed = await C("batches").insertOne({ _id: mixedId, cid, no: 900, items: [dPay.insertedId, new ObjectId(ids.reimb)], total: 2100, by: P.hr._id, bn: "HR Maker", st: "paid", ledger: true, at: new Date() });
  r = await call(P.far, "GET", "/api/payables");
  check("a batch mixing Delhi and other people stays hidden from Delhi finance, even after its lines leave it", !r.j.batches.some((b) => b._id === String(mixed.insertedId)), JSON.stringify(r.j.batches?.map((b) => b.no)));
  r = await call(P.hr, "POST", "/api/payables/hold", { ids: [String(own.insertedId)], hold: true, reason: "my own" });
  check("nobody can hold or unhold their own payment", r.status === 403, `${r.status}`);

  console.log("\n[12] The Payments screen loads");
  const page = await fetch(BASE + "/hr/payments", { headers: { cookie: `sid=${await token(P.hr)}` } });
  check("/hr/payments renders for HR", page.status === 200, `${page.status}`);
  r = await call(P.hr, "GET", "/api/payables");
  const t = r.j.totals ?? {};
  check("totals per status add up to every row", Object.values(t).reduce((a, x) => a + x.n, 0) === r.j.items.length, JSON.stringify(t));
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
