// End-to-end check of the Phase 0 acceptance criteria (safety and compliance hotfixes).
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//      Run this suite FIRST after starting the server: it checks that the server removes the audit expiry index on its
//      first database connection.
//   2. npm run e2e:phase0          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import { hashPw } from "../src/lib/password.ts";
import { enc } from "../src/lib/crypto.ts";
import { codeAt, stepAt } from "../src/lib/totp.ts";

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
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, pw, fails: 0, ...o });
const P = {
  hr: mk("HR Maker", { role: "hr" }),
  fin: mk("Fin Checker", { role: "fin" }),
  emp: mk("Staff One", { eid: "E001", pan: enc("ABCDE1234F"), acc: enc("123456789012"), bank: "SBI", ifsc: "SBIN0000001" }),
  gone: mk("Staff Two", { eid: "E002" }),
  invited: mk("Not Yet", { active: false, pw: undefined }),
};
await C("companies").insertOne({ _id: cid, name: "E2E Phase0 Co", weeklyOff: [0], mail: { invite: false, published: false, approvals: false } });
await C("users").insertMany(Object.values(P));
const month = new Date().toISOString().slice(0, 7);
const reimb = (uid, amt) => ({ _id: new ObjectId(), cid, uid, ty: "reimb", st: "approved", d: { amt, cat: "Travel" }, steps: [], createdAt: new Date() });
const R = [reimb(P.emp._id, 1000), reimb(P.emp._id, 2000), reimb(P.emp._id, 300), reimb(P.emp._id, 400)];
await C("reqs").insertMany([...R, { cid, uid: P.gone._id, ty: "leave", st: "approved", d: {}, steps: [] }]);
await C("payslips").insertMany([{ cid, uid: P.gone._id, m: month, net: 25000, gross: 30000 }, { cid, uid: P.emp._id, m: month, net: 40000, gross: 45000 }]);
await C("atts").insertOne({ cid, uid: P.gone._id, d: `${month}-01`, s: "P" });
// an old database: audit rows expired after 400 days. The server must remove this index on its first connection.
await C("audits").createIndex({ at: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 400 });
await C("audits").insertOne({ cid, bn: "Old", a: "test", e: "test", sm: "500 days old", at: new Date(Date.now() - 500 * 86400e3) });

// ---------------- helpers: real logins with a cookie jar ----------------
const jar = new Map(); // who -> sid
async function call(who, method, path, body) {
  const sid = typeof who === "string" ? jar.get(who) : who?.sid;
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { ...(sid ? { cookie: `sid=${sid}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.getSetCookie?.().find((c) => c.startsWith("sid="));
  if (set && typeof who === "string") jar.set(who, set.slice(4).split(";")[0]);
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {}, h: r.headers, buf: ct.includes("json") ? null : Buffer.from(await r.arrayBuffer()), setCookie: !!set };
}
const login = (who, email, password = PW) => call(who, "POST", "/api/auth/login", { email, password });
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}

try {
  console.log("\n[1] Audit log is kept for good");
  let r = await login("hr", P.hr.email);
  check("HR signs in", r.status === 200 && jar.has("hr"), JSON.stringify(r.j));
  await call("hr", "GET", "/api/employees"); // makes sure the server has connected to the database
  const ttl = (await C("audits").indexes()).filter((i) => i.expireAfterSeconds !== undefined);
  check("the server removed the 400-day expiry index from the audit log", ttl.length === 0, JSON.stringify(ttl));
  check("a 500-day-old audit row still exists", !!(await C("audits").findOne({ sm: "500 days old" })));

  console.log("\n[2] Login doesn't reveal who has an account");
  const a = await login(null, "nobody-here@e2e.test", "whatever-1");
  const b = await login(null, P.emp.email, "wrong-password-1");
  const c = await login(null, P.invited.email, "whatever-1");
  check("unknown email, wrong password and not-activated account get the same answer", a.status === 401 && b.status === 401 && c.status === 401 && a.j.error === b.j.error && b.j.error === c.j.error, JSON.stringify([a.status, b.status, c.status, a.j.error, c.j.error]));

  console.log("\n[3] Deleting an employee never removes a payslip");
  r = await call("hr", "DELETE", `/api/employees/${P.gone._id}`);
  check("removing without a reason is refused", r.status === 400, `${r.status} ${r.j.error}`);
  await login("gone", P.gone.email);
  r = await call("hr", "DELETE", `/api/employees/${P.gone._id}`, { reason: "Duplicate record created by mistake" });
  check("HR removes the employee with a reason", r.status === 200, `${r.status} ${JSON.stringify(r.j)}`);
  check("their payslip is still there", (await C("payslips").countDocuments({ uid: P.gone._id })) === 1);
  check("their requests and attendance are still there", (await C("reqs").countDocuments({ uid: P.gone._id })) === 1 && (await C("atts").countDocuments({ uid: P.gone._id })) === 1);
  const g = await C("users").findOne({ _id: P.gone._id });
  check("the record is kept, marked deleted, with who and why; the email is freed", !!g && !!g.deletedAt && String(g.deletedBy) === String(P.hr._id) && g.delEmail === P.gone.email && g.email !== P.gone.email, JSON.stringify({ email: g?.email, delEmail: g?.delEmail }));
  r = await call("gone", "GET", "/api/me");
  check("their open session stops working", r.status === 401, `${r.status}`);
  r = await call("hr", "GET", "/api/employees?status=all");
  check("they disappear from the employee list", !r.j.items.some((x) => x._id === String(P.gone._id)), r.j.items.map((x) => x.name).join());
  check("removing them again is 404", (await call("hr", "DELETE", `/api/employees/${P.gone._id}`, { reason: "again" })).status === 404);
  check("the removal is in the audit log with its reason", !!(await C("audits").findOne({ a: "delete", sm: /Duplicate record/ })));

  console.log("\n[4] Two people batching the same items: exactly one succeeds");
  await login("fin", P.fin.email);
  r = await call("hr", "GET", "/api/payables");
  check("approved claims made before the ledger appear in it", r.status === 200 && R.every((q) => r.j.items.some((i) => i.label && i.amount === q.d.amt)), `${r.status} ${r.j.error ?? r.j.items?.length}`);
  const pay = async (q) => String((await C("payables").findOne({ sourceId: q._id }))._id);
  const ids = [await pay(R[0]), await pay(R[1])];
  const [x1, x2] = await Promise.all([call("hr", "POST", "/api/batches", { ids }), call("fin", "POST", "/api/batches", { ids })]);
  check("one 200 and one refusal", [x1.status, x2.status].sort().join() === "200,409", `${x1.status} ${x1.j.error ?? ""} / ${x2.status} ${x2.j.error ?? ""}`);
  check("exactly one batch exists and both payments point to it", (await C("batches").countDocuments({ cid })) === 1 && new Set((await C("payables").find({ sourceId: { $in: [R[0]._id, R[1]._id] } }).toArray()).map((q) => String(q.batchId))).size === 1);
  const [y1, y2] = await Promise.all([call("hr", "POST", "/api/batches", { ids: [await pay(R[2])] }), call("hr", "POST", "/api/batches", { ids: [await pay(R[3])] })]);
  check("two different batches made at the same moment get different numbers", y1.status === 200 && y2.status === 200 && y1.j.no !== y2.j.no, `${y1.status} ${y2.status} ${y1.j.no} ${y2.j.no}`);
  const batch = await C("batches").findOne({ cid, _id: (await C("payables").findOne({ sourceId: R[2]._id })).batchId }); // made by HR
  const maker = "hr", checker = "fin";

  console.log("\n[5] Maker-checker and two-step login on payments");
  r = await call(maker, "POST", `/api/batches/${batch._id}/release`);
  check("the batch creator gets 'not allowed' releasing their own batch", r.status === 403 && /maker-checker/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(checker, "POST", `/api/batches/${batch._id}/release`);
  check("the other person without two-step login is refused", r.status === 403 && /two-step/i.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call("hr", "POST", "/api/payroll/bulk", { m: month, paid: true });
  check("marking salary credited without two-step login is refused", r.status === 403, `${r.status} ${r.j.error}`);
  check("...and nothing was marked", (await C("payslips").countDocuments({ cid, paid: true })) === 0);

  console.log("\n[6] Turning on two-step login");
  r = await call(checker, "POST", "/api/auth/mfa/setup", { password: "wrong" });
  check("setup needs the password", r.status === 400, `${r.status}`);
  r = await call(checker, "POST", "/api/auth/mfa/setup", { password: PW });
  const key = r.j.key;
  check("setup gives a key and an otpauth link", r.status === 200 && /^[A-Z2-7]{32}$/.test(key) && r.j.uri.startsWith("otpauth://totp/"), JSON.stringify(r.j).slice(0, 80));
  r = await call(checker, "POST", "/api/auth/mfa/enable", { code: "000000" === codeAt(key, stepAt()) ? "111111" : "000000" });
  check("a wrong first code doesn't turn it on", r.status === 400, `${r.status}`);
  let step = stepAt();
  r = await call(checker, "POST", "/api/auth/mfa/enable", { code: codeAt(key, step) });
  const recovery = r.j.codes ?? [];
  check("the right code turns it on and shows 10 recovery codes once; this session counts as two-step", r.status === 200 && recovery.length === 10 && r.setCookie, `${r.status} ${recovery.length} ${r.setCookie}`);
  const stored = await C("users").findOne({ _id: P[checker]._id });
  check("the key is stored encrypted and recovery codes only as hashes", stored.mfa.on && stored.mfa.key !== key && !stored.mfa.rc.includes(recovery[0]), "");
  r = await call(checker, "POST", `/api/batches/${batch._id}/release`);
  check("the checker, with two-step login, releases the batch", r.status === 200, `${r.status} ${r.j.error}`);
  r = await call(checker, "POST", `/api/batches/${batch._id}/paid`, { ref: "UTR123456", reason: "Checked the bank statement" });
  check("...and records the bank's result", r.status === 200 && r.j.paid === 1, `${r.status} ${r.j.error}`);
  const paid = await C("reqs").find({ _id: R[2]._id }).toArray();
  const b2 = await C("batches").findOne({ _id: batch._id });
  check("items are paid with the reference; the batch records who released and settled it", paid.every((q) => q.st === "paid" && q.pay.ref === "UTR123456") && String(b2.pby) === String(P[checker]._id) && String(b2.rby) === String(P[checker]._id), JSON.stringify(paid.map((q) => q.st)));
  r = await call(checker, "POST", `/api/batches/${batch._id}/paid`, { ref: "UTR999999", reason: "Checked the bank statement" });
  check("marking it paid twice is refused", r.status === 400, `${r.status}`);

  console.log("\n[7] Signing in with two-step login");
  r = await login(null, P[checker].email);
  const ticket = r.j.ticket;
  check("a correct password alone gives a ticket, not a session", r.status === 200 && r.j.mfa === true && !!ticket && !r.setCookie, JSON.stringify({ s: r.status, mfa: r.j.mfa, cookie: r.setCookie }));
  r = await call({ sid: ticket }, "GET", "/api/me");
  check("the ticket can't be used as a session", r.status === 401, `${r.status}`);
  r = await call(null, "POST", "/api/auth/mfa", { ticket, code: "123456" === codeAt(key, stepAt()) ? "654321" : "123456" });
  check("a wrong code is refused", r.status === 401, `${r.status}`);
  step = Math.max(stepAt(), step + 1); // a code newer than the one used to turn it on
  const code = codeAt(key, step);
  r = await call("checker2", "POST", "/api/auth/mfa", { ticket, code });
  check("the right code signs in", r.status === 200 && jar.has("checker2"), `${r.status} ${r.j.error}`);
  r = await call("checker2", "GET", "/api/auth/mfa");
  check("the new session counts as two-step", r.j.on === true && r.j.thisSession === true, JSON.stringify(r.j));
  const t2 = (await login(null, P[checker].email)).j.ticket;
  r = await call(null, "POST", "/api/auth/mfa", { ticket: t2, code });
  check("the same code can't be used twice", r.status === 401, `${r.status}`);
  r = await call(null, "POST", "/api/auth/mfa", { ticket: t2, code: recovery[0] });
  check("a recovery code signs in", r.status === 200 && r.j.recoveryLeft === 9, `${r.status} ${JSON.stringify(r.j)}`);
  const t3 = (await login(null, P[checker].email)).j.ticket;
  r = await call(null, "POST", "/api/auth/mfa", { ticket: t3, code: recovery[0] });
  check("...but only once", r.status === 401, `${r.status}`);
  // a correct password must not reset the code-guess counter (re-login between guesses)
  for (let i = 0; i < 5; i++) {
    const tk = (await login(null, P[checker].email)).j.ticket;
    await call(null, "POST", "/api/auth/mfa", { ticket: tk, code: "000000" === codeAt(key, stepAt()) ? "111111" : "000000" });
  }
  const locked = await C("users").findOne({ _id: P[checker]._id });
  check("5 wrong codes lock codes for 15 minutes, even when the password is re-entered before each guess", locked.mfa.lockTo > Date.now(), JSON.stringify({ fails: locked.mfa.fails, lockTo: locked.mfa.lockTo }));
  r = await call(null, "POST", "/api/auth/mfa", { ticket: (await login(null, P[checker].email)).j.ticket, code: codeAt(key, stepAt() + 1) });
  check("...and then even the right code is refused", r.status === 429, `${r.status} ${r.j.error}`);

  console.log("\n[8] Password reset doesn't bypass two-step login");
  const otp = "246810";
  await C("users").updateOne({ _id: P[checker]._id }, { $set: { otp: createHmac("sha256", process.env.OTP_SECRET).update(P[checker].email + otp).digest("hex"), otpExp: Date.now() + 600e3, otpTries: 0 } });
  r = await call(null, "POST", "/api/auth/reset", { email: P[checker].email, otp, password: "New-pass-2026" });
  check("resetting the password by email code doesn't sign in: back to password + app code", r.status === 200 && r.j.signIn === true && !r.setCookie, JSON.stringify({ s: r.status, j: r.j, cookie: r.setCookie }));

  console.log("\n[9] Backup: PAN and bank numbers masked by default");
  r = await call("hr", "GET", "/api/backup");
  const wb = new ExcelJS.Workbook();
  if (r.buf) await wb.xlsx.load(r.buf);
  const sh = wb.getWorksheet("Employees");
  const head = sh?.getRow(1).values ?? [];
  const row = sh ? [...Array(sh.rowCount).keys()].map((i) => sh.getRow(i + 1).values).find((v) => v.includes("Staff One")) ?? [] : [];
  const pan = row[head.indexOf("PAN")], acc = row[head.indexOf("Account")];
  check("the normal backup shows PAN and account as XXXXXX234F / XXXXXXXX9012", r.status === 200 && pan === "XXXXXX234F" && acc === "XXXXXXXX9012", `${r.status} pan=${pan} acc=${acc}`);
  check("...and nothing in it has the full PAN", !r.buf?.includes("ABCDE1234F"));
  r = await call("hr", "GET", "/api/backup?full=1");
  check("the full backup without a two-step session is refused", r.status === 403, `${r.status} ${r.j.error}`);
  check("both downloads are in the audit log", !!(await C("audits").findOne({ a: "backup", sm: /masked/ })));

  console.log("\n[10] HR resets a lost phone; security headers");
  r = await call("hr", "POST", "/api/auth/mfa/reset", { uid: String(P[checker]._id), reason: "Lost phone" });
  check("a company-wide HR admin can turn off someone's two-step login", r.status === 200, `${r.status} ${r.j.error}`);
  r = await call("checker2", "GET", "/api/me");
  check("their sessions are signed out", r.status === 401, `${r.status}`);
  r = await call("hr", "POST", "/api/auth/mfa/reset", { uid: String(P.hr._id), reason: "self" });
  check("...but never their own", r.status === 400, `${r.status}`);
  r = await fetch(`${BASE}/login`);
  const csp = r.headers.get("content-security-policy") ?? "";
  check("pages send CSP (no framing), X-Frame-Options, nosniff and HSTS", /frame-ancestors 'none'/.test(csp) && r.headers.get("x-frame-options") === "DENY" && r.headers.get("x-content-type-options") === "nosniff" && !!r.headers.get("strict-transport-security"), csp);
  check("no X-Powered-By header", !r.headers.get("x-powered-by"));

  console.log("\n[11] The app refuses to start with a missing or bad secret");
  const start = (env) => new Promise((resolve) => {
    const p = spawn("npx", ["next", "start", "-p", "3109"], { shell: true, env: { ...process.env, NODE_ENV: "production", ...env } });
    let text = "";
    p.stdout.on("data", (d) => (text += d)); p.stderr.on("data", (d) => (text += d));
    const t = setTimeout(() => { p.kill(); resolve({ code: "still running", text }); }, 60_000);
    p.on("exit", (code) => { clearTimeout(t); resolve({ code, text }); });
  });
  let out = await start({ DATA_KEY: "not-hex" });
  check("next start exits with an error naming DATA_KEY (not its value)", out.code !== 0 && out.code !== "still running" && /DATA_KEY must be exactly 64 hex/.test(out.text) && !out.text.includes("not-hex"), `exit=${out.code} ${out.text.slice(-300)}`);
  // "removed": a whitespace-only value counts as missing, and .env files never override a variable that is already set
  out = await start({ JWT_SECRET: " " });
  check("next start with JWT_SECRET removed exits with 'JWT_SECRET is missing'", out.code !== 0 && out.code !== "still running" && /JWT_SECRET is missing/.test(out.text), `exit=${out.code} ${out.text.slice(-300)}`);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
