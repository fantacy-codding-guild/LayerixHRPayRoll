// End-to-end check of Phase 4b-4e: payout calendar and reminders, bank file formats, bank result upload, settled-till report.
//
//   1. build, then start the app on the test database with mail off and a cron secret:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= CRON_SECRET=e2e-cron-secret COOKIE_INSECURE=1 npx next start -p 3100
//   2. npm run e2e:payouts          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
// Sessions are minted with JWT_SECRET; `mfa: true` stands for a session opened with a two-step code.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { enc } from "../src/lib/crypto.ts";
import { addDays } from "../src/lib/dates.ts";
import { dueFor, payoutDates } from "../src/lib/schedule.ts";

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
const month = today.slice(0, 7);

// ---------------- seed ----------------
const cid = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.slice(0, 6).toUpperCase(), basic: 50000, ...o });
const P = {
  hr: mk("HR Maker", { role: "hr" }), fin: mk("Fin Checker", { role: "fin" }), fin2: mk("Fin Second", { role: "fin" }), md: mk("Owner MD", { role: "md" }),
  pune: mk("Pune Staff", { branch: "Pune", bank: "SBI", acc: enc("123456789012"), ifsc: "SBIN0000001" }),
  delhi: mk("Delhi Staff", { branch: "Delhi", bank: "HDFC", acc: enc("998877665544"), ifsc: "HDFC0000001" }),
  c: mk("Staff Gamma", { branch: "Delhi" }),
};
await C("companies").insertOne({ _id: cid, name: "E2E Payouts Co", weeklyOff: [0], salaryDay: 7, branches: ["Pune", "Delhi"], mail: { invite: false, published: false, approvals: false }, policy: { claimDays: 30, billAbove: 500, loanMultiple: 3, loanMonths: 24 } });
await C("users").insertMany(Object.values(P));
const slip = { _id: new ObjectId(), cid, uid: P.pune._id, m: month, wd: 26, lop: 0, cl: 0, ml: 0, basic: 40000, gross: 40000, net: 40000, payDate: today, paid: false, pub: false, __v: 0, ex: [] };
await C("payslips").insertOne(slip);

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u, mfa) => new SignJWT(mfa ? { tv: 0, n: n++, mfa: true } : { tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body, mfa = false, headers = {}) {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE + path, { method, headers: { ...(u ? { cookie: `sid=${await token(u, mfa)}` } : {}), ...(body && !isForm ? { "content-type": "application/json" } : {}), ...headers }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {}, text: ct.includes("json") ? "" : await r.text(), h: r.headers };
}
const form = (name, text, extra = {}) => { const f = new FormData(); f.append("file", new Blob([text], { type: "text/csv" }), name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const payOf = (sourceId) => C("payables").findOne({ sourceId: new ObjectId(String(sourceId)) });
let bill = 0;
async function approvedClaim(u, amt) {
  const r = await call(u, "POST", "/api/requests", { ty: "reimb", cat: "Travel", amt, date: today, billNo: `PO-${++bill}`, note: "e2e" });
  for (let i = 0; i < 4; i++) {
    const q = await C("reqs").findOne({ _id: new ObjectId(r.j.id) });
    if (q.st !== "pending") break;
    for (const who of [P.hr, P.md, P.fin]) if ((await call(who, "POST", "/api/approvals", { ids: [r.j.id], decision: "approved", note: "ok" })).j.results?.[0]?.ok) break;
  }
  return r.j.id;
}

try {
  console.log("\n[1] Default schedules: salary on the salary day, claims on the 5th and 20th");
  let r = await call(P.hr, "GET", "/api/payouts");
  const sal = r.j.schedules?.find((s) => s.sources.includes("salary")), clm = r.j.schedules?.find((s) => s.sources.includes("reimbursement"));
  check("two schedules appear on first visit", r.status === 200 && r.j.schedules.length === 2 && r.j.canEdit === true, `${r.status} ${JSON.stringify(r.j.schedules?.map((s) => s.text))}`);
  check("salary follows the company's salary day; claims are the 5th and 20th", JSON.stringify(sal?.days) === "[7]" && JSON.stringify(clm?.days) === "[5,20]" && clm.text === "Monthly on the 5th and 20th at 10:00", JSON.stringify([sal?.days, clm?.text]));
  check("HR gets branch, department and people lists to pick from", r.j.branches?.includes("Pune") && r.j.people?.some((p) => p.name === "Pune Staff"));
  r = await call(P.md, "GET", "/api/payouts");
  check("the MD sees the calendar but can't edit it (and gets no people list)", r.status === 200 && r.j.canEdit === false && !r.j.people, `${r.status}`);
  check("an employee can't see it", (await call(P.c, "GET", "/api/payouts")).status === 403);

  console.log("\n[2] HR sets salary to the 1st (one payout a month) and claims stay twice a month");
  const salBody = { name: "Salary", sources: ["salary"], freq: "monthly", days: [1], time: "10:00", cutoffDays: 0, remindDays: 3, scope: "all", active: true };
  r = await call(P.md, "PUT", `/api/payouts/${sal.id}`, salBody);
  check("the MD can't change it", r.status === 403, `${r.status}`);
  r = await call(P.hr, "PUT", `/api/payouts/${sal.id}`, { ...salBody, time: "25:00" });
  check("a wrong time is refused", r.status === 400, `${r.status}`);
  r = await call(P.hr, "PUT", `/api/payouts/${sal.id}`, salBody);
  check("HR sets salary to the 1st at 10:00", r.status === 200 && (await C("payoutschedules").findOne({ _id: new ObjectId(sal.id) })).days[0] === 1, `${r.status} ${r.j.error ?? ""}`);
  check("...and new payslips will use the 1st as the salary date", (await C("companies").findOne({ _id: cid })).salaryDay === 1);

  console.log("\n[3] A weekly schedule for one branch; items get the due date of their own schedule");
  r = await call(P.hr, "POST", "/api/payouts", { name: "Pune weekly claims", sources: ["expense", "reimbursement", "loan"], freq: "weekly", weekday: 5, time: "16:00", cutoffDays: 1, remindDays: 1, scope: "branch", scopeIds: ["Pune"] });
  const weeklyId = r.j.id;
  check("HR adds a weekly Friday schedule for Pune", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  const pClaim = await approvedClaim(P.pune, 1500), dClaim = await approvedClaim(P.delhi, 2500);
  const pp = await payOf(pClaim), dp = await payOf(dClaim);
  const weekly = { sources: ["reimbursement"], freq: "weekly", weekday: 5, cutoffDays: 1 }, twice = { sources: ["reimbursement"], freq: "monthly", days: [5, 20], cutoffDays: 2 };
  check("a Pune claim is due on the next Friday after its 1-day cut-off", pp?.dueDate === dueFor(weekly, today) && String(pp.payGroupId) === weeklyId, JSON.stringify({ due: pp?.dueDate, want: dueFor(weekly, today) }));
  check("a Delhi claim is due on the next 5th or 20th after its 2-day cut-off", dp?.dueDate === dueFor(twice, today) && String(dp.payGroupId) === clm.id, JSON.stringify({ due: dp?.dueDate, want: dueFor(twice, today) }));
  r = await call(P.hr, "GET", `/api/payouts?from=${today}&to=${addDays(today, 40)}`);
  const fridays = payoutDates(weekly, today, addDays(today, 40)), monthly = payoutDates(twice, today, addDays(today, 40));
  const hasAll = (dates, name) => dates.every((d) => r.j.days.find((x) => x.date === d)?.items.some((i) => i.name === name));
  check("one calendar shows every weekly Friday and every monthly date", hasAll(fridays, "Pune weekly claims") && hasAll(monthly, "Reimbursements and claims"), JSON.stringify(r.j.days?.slice(0, 6)));

  console.log("\n[4] Changing a schedule re-dates waiting items");
  r = await call(P.hr, "PUT", `/api/payouts/${clm.id}`, { name: "Reimbursements and claims", sources: ["expense", "reimbursement", "loan"], freq: "monthly", days: [10, 25], time: "10:00", cutoffDays: 2, remindDays: 3, scope: "all" });
  const dp2 = await payOf(dClaim);
  check("moving claims to the 10th and 25th moves the waiting Delhi claim", r.status === 200 && r.j.moved >= 1 && dp2.dueDate === dueFor({ ...twice, days: [10, 25] }, today), JSON.stringify({ moved: r.j.moved, due: dp2.dueDate }));

  console.log("\n[5] Banner: next payout with totals");
  r = await call(P.hr, "GET", "/api/payouts/next");
  const nx = r.j.items?.find((x) => x.id === clm.id);
  check("the banner shows the next claims payout, 1 payment of Rs 2,500", r.status === 200 && nx?.n === 1 && nx?.amount === 2500 && nx.date === dp2.dueDate, JSON.stringify(nx));
  check("an employee gets no banner", (await call(P.c, "GET", "/api/payouts/next")).status === 403);

  console.log("\n[6] Reminders before each payout, once");
  check("the reminder cron refuses a missing secret", (await call(null, "POST", "/api/cron/payouts")).status === 401);
  const soon = addDays(today, 1);
  await call(P.hr, "PUT", `/api/payouts/${clm.id}`, { name: "Reimbursements and claims", sources: ["expense", "reimbursement", "loan"], freq: "monthly", days: [Number(soon.slice(8))], time: "00:00", cutoffDays: 0, remindDays: 3, scope: "all" });
  r = await call(null, "POST", "/api/cron/payouts", undefined, false, { authorization: `Bearer ${CRON}` });
  const s1 = await C("payoutschedules").findOne({ _id: new ObjectId(clm.id) });
  check("a payout tomorrow with a 3-day reminder: the reminder goes out", r.status === 200 && r.j.sent >= 1 && s1.sent.includes(soon), `${r.status} ${JSON.stringify(r.j)} ${JSON.stringify(s1.sent)}`);
  r = await call(null, "POST", "/api/cron/payouts", undefined, false, { authorization: `Bearer ${CRON}` });
  check("running the cron again doesn't send it twice", r.j.sent === 0, JSON.stringify(r.j));

  console.log("\n[7] Bank file format mapped from the bank's own sample");
  const sample = "Debit Account,Beneficiary Name,Beneficiary Account No,IFSC Code,Amount,Payment Mode,Remarks,Customer Ref\n";
  r = await call(P.hr, "POST", "/api/bank-templates/inspect", form("sbi-bulk.csv", sample));
  const sugg = Object.fromEntries((r.j.columns ?? []).map((c) => [c.header, c.field]));
  check("the sample's headings are read and mapped sensibly", r.status === 200 && sugg["Beneficiary Account No"] === "acc" && sugg["IFSC Code"] === "ifsc" && sugg["Amount"] === "amount" && sugg["Customer Ref"] === "lineRef" && sugg["Beneficiary Name"] === "name", JSON.stringify(sugg));
  const columns = r.j.columns.map((c) => (c.header === "Debit Account" ? { ...c, field: "fixed", value: "00011122233" } : c));
  const tplBody = { name: "SBI bulk", bank: "SBI", format: "csv", delimiter: ",", header: true, isDefault: true, columns, resp: { ref: "Customer Ref", status: "Status", utr: "UTR", reason: "Reason", okWords: ["success"] } };
  check("the MD can't add a bank format", (await call(P.md, "POST", "/api/bank-templates", tplBody)).status === 403);
  check("a format without the account column is refused", (await call(P.hr, "POST", "/api/bank-templates", { ...tplBody, columns: columns.filter((c) => c.field !== "acc") })).status === 400);
  r = await call(P.hr, "POST", "/api/bank-templates", tplBody);
  const tplId = r.j.id;
  check("HR saves the SBI format with a fixed debit account and the result-file mapping", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  const bad = columns.concat([{ header: "Alt Account", field: "acc" }]);
  r = await call(P.hr, "POST", "/api/bank-templates", { ...tplBody, name: "Redirect", columns: bad });
  check("a format can't map the account twice", r.status === 400 && /one column only/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.hr, "POST", "/api/bank-templates", { ...tplBody, name: "Redirect", columns: columns.map((c) => (c.header === "Beneficiary Account No" ? { ...c, field: "fixed", value: "55554444333" } : c)).concat([{ header: "Acct", field: "acc" }]) });
  check("a fixed value in the beneficiary account column is refused", r.status === 400 && /who is paid/.test(r.j.error), `${r.status} ${r.j.error}`);
  let tl = await call(P.fin, "GET", "/api/bank-templates");
  let tv = tl.j.items.find((t) => t._id === tplId);
  check("a new format waits for approval", tv && tv.ok === false && tl.j.canApprove === true, JSON.stringify({ ok: tv?.ok, can: tl.j.canApprove }));
  r = await call(P.hr, "POST", `/api/bank-templates/${tplId}/approve`, { seen: tv.updatedAt });
  check("the person who saved it can't approve it", r.status === 403, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.fin, "POST", `/api/bank-templates/${tplId}/approve`, { seen: "2020-01-01T00:00:00.000Z" });
  check("approving a version you didn't see is refused", r.status === 409, `${r.status}`);

  console.log("\n[8] Bank file: a 5-minute link, only for the person who asked");
  await call(P.hr, "PUT", `/api/payroll/${slip._id}`, { pub: true });
  const ids = [String((await payOf(pClaim))._id), String((await payOf(dClaim))._id), String((await payOf(slip._id))._id)];
  r = await call(P.hr, "POST", "/api/batches", { ids, mode: "NEFT" });
  const bid = r.j.id;
  check("HR prepares a batch of two claims and a salary", r.status === 200 && r.j.n === 3, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.fin, "POST", `/api/batches/${bid}/file`, { tpl: tplId }, true);
  check("no bank file before the batch is released", r.status === 409, `${r.status}`);
  await call(P.fin, "POST", `/api/batches/${bid}/release`, undefined, true);
  r = await call(P.fin, "POST", `/api/batches/${bid}/file`, { tpl: tplId }, true);
  check("an unapproved format can't make a bank file", r.status === 409 && /approval/.test(r.j.error), `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.fin, "POST", `/api/batches/${bid}/result`, form("result.csv", "Customer Ref,Status\nX,Success\n", { tpl: tplId }), true);
  check("an unapproved format can't record results", r.status === 409, `${r.status} ${r.j.error ?? ""}`);
  tv = (await call(P.fin, "GET", "/api/bank-templates")).j.items.find((t) => t._id === tplId);
  r = await call(P.fin, "POST", `/api/bank-templates/${tplId}/approve`, { seen: tv.updatedAt });
  check("finance approves the version it reviewed", r.status === 200 && (await C("banktemplates").findOne({ _id: new ObjectId(tplId) })).ok === true, `${r.status} ${r.j.error ?? ""}`);
  check("the approval is audited with the fixed values", !!(await C("audits").findOne({ a: "approve", sm: /00011122233/ })));
  r = await call(P.hr, "PUT", `/api/bank-templates/${tplId}`, { ...tplBody, columns: columns.map((c) => (c.header === "Debit Account" ? { ...c, value: "00099988877" } : c)) });
  check("changing an approved format puts it back to waiting", r.status === 200 && (await C("banktemplates").findOne({ _id: new ObjectId(tplId) })).ok === false, `${r.status} ${r.j.error ?? ""}`);
  r = await call(P.hr, "PUT", `/api/bank-templates/${tplId}`, tplBody);
  tv = (await call(P.fin, "GET", "/api/bank-templates")).j.items.find((t) => t._id === tplId);
  await call(P.fin, "POST", `/api/bank-templates/${tplId}/approve`, { seen: tv.updatedAt });
  r = await call(P.fin, "POST", `/api/batches/${bid}/file`, { tpl: tplId });
  check("asking for the file needs two-step login", r.status === 403, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${bid}/file`, { tpl: tplId }, true);
  const url = r.j.url;
  check("finance gets a link that expires in 5 minutes", r.status === 200 && /\/file\?t=/.test(url ?? "") && r.j.minutes === 5, `${r.status} ${JSON.stringify(r.j)}`);
  r = await call(P.hr, "GET", url, undefined, true);
  check("someone else can't use that link", r.status === 403, `${r.status}`);
  r = await call(P.fin, "GET", url.replace(/t=[^&]+/, "t=forged"), undefined, true);
  check("a forged or expired link is refused", r.status === 410, `${r.status}`);
  r = await call(P.fin, "GET", url, undefined, true);
  const lines = r.text.trim().split(/\r?\n/);
  check("the file follows the bank's columns, with the fixed debit account and real account numbers", r.status === 200 && lines[0] === sample.trim() && lines.some((l) => l.startsWith("00011122233,Pune Staff,123456789012,SBIN0000001,1500,NEFT")) && /no-store/.test(r.h.get("cache-control") ?? ""), lines.slice(0, 3).join(" | "));

  console.log("\n[9] Uploading the bank's result file");
  const ref = async (src) => (await payOf(src)).lineRef;
  const result = `Customer Ref,Status,UTR,Reason\n${await ref(pClaim)},Success,SBIN26001,\n${await ref(dClaim)},Failed,,Account closed\nB999-001,Success,X9,\n`;
  r = await call(P.fin, "POST", `/api/batches/${bid}/result`, form("result.csv", result, { tpl: tplId, dryRun: "1" }), true);
  check("checking the file shows 1 paid, 1 failed, 1 unmatched row and 1 line not in the file, and saves nothing", r.status === 200 && r.j.paid.length === 1 && r.j.failed.length === 1 && r.j.unmatched.length === 1 && r.j.notInFile.length === 1 && (await payOf(pClaim)).status === "released", `${r.status} ${r.j.error ?? ""} ${JSON.stringify({ p: r.j.paid?.length, f: r.j.failed?.length, u: r.j.unmatched?.length, n: r.j.notInFile?.length })}`);
  r = await call(P.hr, "POST", `/api/batches/${bid}/result`, form("result.csv", result, { tpl: tplId }), true);
  check("the preparer can't upload the result", r.status === 403, `${r.status}`);
  r = await call(P.fin, "POST", `/api/batches/${bid}/result`, form("result.csv", result, { tpl: tplId }), true);
  const pp3 = await payOf(pClaim), dp3 = await payOf(dClaim), sp3 = await payOf(slip._id);
  check("matched lines are recorded: paid with its UTR; failed back in the queue with the bank's reason", r.status === 200 && pp3.status === "paid" && pp3.utr === "SBIN26001" && dp3.status === "approved" && dp3.failReason === "Account closed" && !dp3.batchId, `${r.status} ${r.j.error ?? ""} ${pp3.status} ${dp3.status}`);
  let bt = await C("batches").findOne({ _id: new ObjectId(bid) });
  check("the salary line not in the file stays open; the batch is not settled yet; the unknown row is kept for checking", sp3.status === "released" && bt.st === "released" && bt.unmatched?.length === 1 && bt.unmatched[0].ref === "B999-001", JSON.stringify({ s: sp3.status, b: bt.st, u: bt.unmatched }));
  r = await call(P.fin, "POST", `/api/batches/${bid}/paid`, { ref: "SAL-JAN", reason: "Checked the bank statement" }, true);
  bt = await C("batches").findOne({ _id: new ObjectId(bid) });
  check("finance records the last line by hand; the batch is now settled", r.status === 200 && (await payOf(slip._id)).status === "paid" && bt.st === "paid" && bt.paidN === 2 && bt.failN === 1, `${r.status} ${r.j.error ?? ""} ${bt.st}`);
  r = await call(P.fin, "POST", "/api/batches", { ids: [String(pp3._id)] });
  check("a paid line can't be batched again", r.status === 409, `${r.status}`);

  console.log("\n[10] Settled-till report");
  await call(P.c, "POST", "/api/requests", { ty: "reimb", cat: "Travel", amt: 700, date: today, billNo: "PO-PENDING", note: "e2e" }); // still in approval
  const from = addDays(today, -10), to = addDays(today, 60);
  r = await call(P.fin, "GET", `/api/payouts/report?from=${from}&to=${to}`);
  const b = r.j.buckets;
  const all = (await C("payables").find({ cid, status: { $ne: "cancelled" }, dueDate: { $gte: from, $lte: to } }).toArray()).reduce((a, x) => a + x.amount, 0);
  check("paid + pending + upcoming add up to every approved payment due in the range", r.status === 200 && b.paid.amt + b.pending.amt + b.upcoming.amt === all && r.j.approvedTotal === all, JSON.stringify({ b, all }));
  check("paid holds the claim and the salary (Rs 41,500)", b.paid.amt === 41500, JSON.stringify(b.paid));
  check("the failed claim waits again and is listed as failed", b.pending.amt + b.upcoming.amt === 2500 && r.j.failed.some((x) => x.reason === "Account closed"), JSON.stringify(r.j.failed));
  check("a claim still being approved shows under 'in approval'", b.inApproval.n === 1 && b.inApproval.amt === 700, JSON.stringify(b.inApproval));
  const rec = r.j.batches.find((x) => x.paid === 41500);
  check("batch reconciliation: total = paid + failed, nothing open", rec && rec.total === 44000 && rec.failed === 2500 && rec.open === 0 && rec.settled, JSON.stringify(rec));
  check("'settled till' is the day before the oldest unpaid item", r.j.settledTill === addDays(dp3.dueDate, -1), `${r.j.settledTill} vs ${dp3.dueDate}`);
  check("a bad range is refused", (await call(P.fin, "GET", `/api/payouts/report?from=${to}&to=${from}`)).status === 400);
  check("an employee can't see the report", (await call(P.c, "GET", `/api/payouts/report?from=${from}&to=${to}`)).status === 403);

  console.log("\n[11] Large batches need two different people to release them");
  check("the MD can't change the limit", (await call(P.md, "PUT", "/api/payouts/policy", { dualAbove: 1000 })).status === 403);
  r = await call(P.hr, "PUT", "/api/payouts/policy", { dualAbove: 1000 });
  check("HR sets: batches above Rs 1,000 need two releasers", r.status === 200 && (await C("companies").findOne({ _id: cid })).dualAbove === 1000, `${r.status}`);
  r = await call(P.hr, "POST", "/api/batches", { ids: [String(dp3._id)] }); // the failed Rs 2,500 claim, paid again
  const big = r.j.id;
  r = await call(P.fin, "POST", `/api/batches/${big}/release`, undefined, true);
  let bg = await C("batches").findOne({ _id: new ObjectId(big) });
  check("the first releaser's approval is recorded; the batch is not released yet", r.status === 200 && r.j.released === false && bg.st === "prepared" && bg.appr?.length === 1, `${r.status} ${JSON.stringify(r.j)}`);
  r = await call(P.fin, "POST", `/api/batches/${big}/release`, undefined, true);
  check("the same person can't give the second approval", r.status === 403 && /second, different person/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.fin2, "POST", `/api/batches/${big}/release`, undefined, true);
  bg = await C("batches").findOne({ _id: new ObjectId(big) });
  check("a second, different person releases it", r.status === 200 && r.j.released === true && bg.st === "released" && String(bg.rby) === String(P.fin2._id), `${r.status} ${JSON.stringify(r.j)}`);
  check("both approvals are in the audit log", !!(await C("audits").findOne({ a: "approve", sm: /first of two/ })) && !!(await C("audits").findOne({ a: "release", sm: /first approved by Fin Checker/ })));

  console.log("\n[12] Pages load");
  for (const p of ["/hr/payouts", "/hr/bank-formats", "/hr/payments"]) {
    const page = await fetch(BASE + p, { headers: { cookie: `sid=${await token(P.hr)}` } });
    check(`${p} renders`, page.status === 200, `${page.status}`);
  }
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
