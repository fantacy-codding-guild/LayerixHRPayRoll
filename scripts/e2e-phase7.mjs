// End-to-end check of first-time setup (email-verified, closed once the company exists), data keys, branding, the
// full export and required two-step login.
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 CRON_SECRET=e2e-cron-secret COMPANY_KEYS=on \
//          npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:phase7          (add -- --keep to leave the test data)
//
// The emailed code is unknown to the test, so it writes the hash of a known code into the pending signup (same HMAC as
// the server, OTP_SECRET). Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { execFileSync } from "node:child_process";
import { crc32, deflateSync, gunzipSync } from "node:zlib";
import { enc, hmac } from "../src/lib/crypto.ts";

const BASE = process.env.E2E_BASE ?? "http://localhost:3100";
const URI = process.env.E2E_MONGODB_URI ?? "";
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0];
if (!dbName.endsWith("_e2e")) { console.error(`Refusing: test database must end in _e2e (got "${dbName}")`); process.exit(1); }
const keep = process.argv.includes("--keep");

await mongoose.connect(URI);
const db = mongoose.connection.db;
await db.dropDatabase();
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;

let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
let ipN = 10;
async function post(path, body, { ip = `203.0.113.${ipN++}`, cookie } = {}) {
  const r = await fetch(BASE + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", "x-real-ip": ip, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const jar = Object.fromEntries(r.headers.getSetCookie().map((c) => c.split(";")[0].split("=")).map(([k, ...v]) => [k, v.join("=")]));
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: jar.sid ? `sid=${jar.sid}` : "", su: jar.su ? `su=${jar.su}` : "" };
}
async function get(path, cookie) {
  const r = await fetch(BASE + path, { redirect: "manual", headers: cookie ? { cookie } : {} });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const sid = async (u, mfa = true) => `sid=${await new SignJWT({ tv: 0, n: n++, ...(mfa ? { mfa: true } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret)}`;

// people of an older-format company (DATA_KEY bank number, no company key yet); the company record itself is added
// after first-time setup, which only works on a database with no company
const oldCid = new ObjectId();
const oldHr = { _id: new ObjectId(), cid: oldCid, email: "hr@older-e2e.test", name: "Older HR", role: "hr", active: true, exited: false, tv: 0 };
const oldEmp = { _id: new ObjectId(), cid: oldCid, email: "emp@older-e2e.test", name: "Older Emp", eid: "OLD1", role: "emp", active: true, exited: false, tv: 0,
  basic: 20000, hra: 8000, doj: "2025-01-01", bank: "SBI", ifsc: "SBIN0000001", acc: enc("111122223333"), pan: enc("ABCDE1234F") };
await C("users").insertMany([oldHr, oldEmp]);

const form = (email, extra = {}) => ({ name: "Signup E2E Pvt Ltd", hrName: "Asha Signup", email, password: "Str0ng-Passw0rd!", state: "Karnataka", ...extra });

try {
  console.log("\n[1] first-time setup is open on an empty database");
  let r = await get("/api/auth/signup");
  check("open while there is no company", r.status === 200 && r.j.open === true, JSON.stringify(r.j));

  console.log("\n[2] step 1: refusals");
  const ip = "203.0.113.200";
  const burst = [];
  for (let i = 0; i < 6; i++) burst.push((await post("/api/auth/signup", form("bogus"), { ip })).status);
  check("6th attempt from one network in an hour -> 429", burst.slice(0, 5).every((s) => s !== 429) && burst[5] === 429, burst.join(","));

  console.log("\n[3] step 1: a new address gets a code, nothing is created yet");
  const email = "asha@signup-e2e.test";
  r = await post("/api/auth/signup", form(email));
  const su = r.su;
  check("accepted, asks for the code, and binds it to this browser", r.status === 200 && r.j.verify === true && /^su=[\w-]{32}$/.test(su), JSON.stringify(r.j));
  const pend = await C("signups").findOne({ email });
  check("pending signup stored with a hashed code and hashed password", !!pend && /^[0-9a-f]{64}$/.test(pend.otp) && pend.pw && !pend.pw.includes("Str0ng"));
  check("no company or user yet", !(await C("companies").findOne({ name: "Signup E2E Pvt Ltd" })) && !(await C("users").findOne({ email })));
  r = await post("/api/auth/signup", form(email), { cookie: su });
  check("asking again within a minute -> 429, and the browser keeps its binding", r.status === 429 && !r.su, JSON.stringify(r.j));
  r = await post("/api/auth/signup", form(oldHr.email));
  check("an address that already has an account gets the same answer", r.status === 200 && r.j.verify === true);
  check("... and no pending signup for it", !(await C("signups").findOne({ email: oldHr.email })));

  console.log("\n[4] step 2: the code");
  await C("signups").updateOne({ email }, { $set: { otp: hmac(`signup:${email}:424242`) } });
  r = await post("/api/auth/signup/verify", { email, otp: "424242" });
  check("the right code from another browser (no binding cookie) -> 400", r.status === 400, JSON.stringify(r.j));
  r = await post("/api/auth/signup/verify", { email, otp: "424242" }, { cookie: "su=" + "A".repeat(32) });
  check("the right code with someone else's binding -> 400", r.status === 400 && (await C("signups").findOne({ email }))?.tries === 0, JSON.stringify(r.j));
  r = await post("/api/auth/signup/verify", { email, otp: "111111" }, { cookie: su });
  check("wrong code -> 400", r.status === 400, JSON.stringify(r.j));
  check("a try was used", (await C("signups").findOne({ email }))?.tries === 1);
  const both = await Promise.all([post("/api/auth/signup/verify", { email, otp: "424242" }, { cookie: su }), post("/api/auth/signup/verify", { email, otp: "424242" }, { cookie: su })]);
  const okOne = both.filter((x) => x.status === 200);
  check("right code: exactly one of two parallel tries creates the company", okOne.length === 1, both.map((x) => x.status).join(","));
  const cookie = okOne[0]?.cookie;
  const co = await C("companies").findOne({ name: "Signup E2E Pvt Ltd" });
  const hr = await C("users").findOne({ email });
  check("one company, one HR admin, signed in", (await C("companies").countDocuments({ name: "Signup E2E Pvt Ltd" })) === 1 && hr?.role === "hr" && String(hr.cid) === String(co?._id) && /^sid=/.test(cookie ?? ""));
  check("the pending signup is gone (one use)", !(await C("signups").findOne({ email })));
  r = await post("/api/auth/signup/verify", { email, otp: "424242" }, { cookie: su });
  check("the same code again is refused (setup is closed now)", r.status === 400 || r.status === 403, `status ${r.status}`);
  check("the new company has its own data key, never sent out", typeof co?.dek === "string" && co.dek.length > 40);
  r = await get("/api/company", cookie);
  check("company settings don't include the key", r.status !== 200 || !JSON.stringify(r.j).includes(co.dek), `status ${r.status}`);
  check("audit row written", !!(await C("audits").findOne({ cid: co._id, act: "signup" })) || !!(await C("audits").findOne({ cid: co._id })));

  console.log("\n[4b] setup closes once the company exists");
  r = await get("/api/auth/signup");
  check("closed", r.status === 200 && r.j.open === false, JSON.stringify(r.j));
  r = await post("/api/auth/signup", form("second@signup-e2e.test"));
  check("a second company can't be started -> 403", r.status === 403, JSON.stringify(r.j));
  check("still exactly one company", (await C("companies").countDocuments()) === 1);
  // the older-format company (inserted directly: it stands for data written before company keys existed)
  await C("companies").insertOne({ _id: oldCid, name: "E2E Older Co", orgV2: false, weeklyOff: [0], mail: { invite: false, published: false, approvals: false } });

  console.log("\n[5] data keys: an older company gets a key at sign-in, new writes use it, old values still read");
  const hrSid = await sid(oldHr);
  r = await get(`/api/employees/${oldEmp._id}`, hrSid);
  check("older-format bank number and PAN still read", r.status === 200 && r.j.acc === "111122223333" && r.j.pan === "ABCDE1234F", JSON.stringify({ s: r.status, acc: r.j.acc, pan: r.j.pan }));
  const oldCo = await C("companies").findOne({ _id: oldCid });
  check("the company got a key on first sign-in", typeof oldCo?.dek === "string");
  r = await fetch(`${BASE}/api/employees/${oldEmp._id}`, { method: "PUT", headers: { cookie: hrSid, "content-type": "application/json" },
    body: JSON.stringify({ name: oldEmp.name, email: oldEmp.email, eid: oldEmp.eid, doj: "2025-01-01", basic: 20000, hra: 8000, bank: "SBI", ifsc: "SBIN0000001", acc: "444455556666", pan: "ABCDE1234F" }) });
  check("HR updates the bank number", r.status === 200, `status ${r.status} ${await r.text().catch(() => "")}`.slice(0, 300));
  let raw = await C("users").findOne({ _id: oldEmp._id });
  check("stored under the company key (v2:<company>:...)", raw.acc.startsWith(`v2:${oldCid}:`) && !raw.acc.includes("4444"), raw.acc.slice(0, 40));
  check("the PAN left untouched is still in the older format", !raw.pan.startsWith("v2:"));
  r = await get(`/api/employees/${oldEmp._id}`, hrSid);
  check("reads back the new number", r.j.acc === "444455556666");

  console.log("\n[6] migrate:keys");
  const run = (...a) => execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts/migrate-keys.mjs", ...a], { env: { ...process.env, MONGODB_URI: URI }, encoding: "utf8" });
  const dry = run();
  check("dry run reports the older value and writes nothing", /users: \d+ on company keys, 1 on DATA_KEY/.test(dry) && !(await C("users").findOne({ _id: oldEmp._id })).pan.startsWith("v2:"), dry.split("\n").filter((l) => l.startsWith("users")).join(" "));
  const ap = run("--apply");
  raw = await C("users").findOne({ _id: oldEmp._id });
  check("--apply re-seals it under the company key", raw.pan.startsWith(`v2:${oldCid}:`), ap.split("\n").filter((l) => l.startsWith("users")).join(" "));
  r = await get(`/api/employees/${oldEmp._id}`, hrSid);
  check("the app still reads it", r.j.pan === "ABCDE1234F" && r.j.acc === "444455556666");
  let rotRefused = false;
  try { run("--rotate"); } catch { rotRefused = true; }
  check("--rotate without NEW_DATA_KEY is refused", rotRefused);

  console.log("\n[7] one company's ciphertext is useless in another company's record");
  const sCo = await C("users").findOne({ _id: oldEmp._id });
  const victim = { _id: new ObjectId(), cid: co._id, email: "x@signup-e2e.test", name: "Other Emp", eid: "X1", role: "emp", active: true, exited: false, tv: 0, doj: "2025-01-01", acc: sCo.acc.replace(String(oldCid), String(co._id)) };
  await C("users").insertOne(victim);
  r = await get(`/api/employees/${victim._id}`, cookie);
  check("a copied value with its company id swapped does not decrypt", r.status === 200 && r.j.acc !== "444455556666", JSON.stringify({ s: r.status, acc: String(r.j.acc).slice(0, 20) }));

  console.log("\n[8] branding (7.5)");
  const png = (w, h) => {
    const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h, 0x40);
    for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  };
  const up = async (who, bytes, name, type) => {
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type }), name);
    const r = await fetch(`${BASE}/api/company/brand`, { method: "POST", headers: { cookie: who }, body: fd });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  r = await get("/api/company/brand", cookie);
  check("a new company starts with no logo and the default colour", r.status === 200 && r.j.logo === null && r.j.color === "#014098" && r.j.custom === false, JSON.stringify(r.j));
  r = await up(cookie, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), "x.svg", "image/svg+xml");
  check("SVG refused", r.status === 400, JSON.stringify(r.j));
  r = await up(cookie, Buffer.concat([png(64, 32).subarray(0, 16), Buffer.from("not really an image")]), "x.png", "image/png");
  check("a broken PNG refused", r.status === 400, JSON.stringify(r.j));
  r = await up(cookie, png(8, 8), "tiny.png", "image/png");
  check("a tiny image refused", r.status === 400, JSON.stringify(r.j));
  r = await up(cookie, png(240, 80), "logo.png", "image/png");
  check("a real PNG logo accepted", r.status === 200 && /^\/api\/company\/logo\?v=\d+$/.test(r.j.logo ?? ""), JSON.stringify(r.j));
  const lr = await fetch(BASE + "/api/company/logo", { headers: { cookie } });
  check("the logo is served as PNG with nosniff", lr.status === 200 && lr.headers.get("content-type") === "image/png" && lr.headers.get("x-content-type-options") === "nosniff");
  const other = await fetch(BASE + "/api/company/logo", { headers: { cookie: hrSid } });
  check("another company's people get their own (none), not this one", other.status === 404, `status ${other.status}`);
  const anon = await fetch(BASE + "/api/company/logo");
  check("signed out: no logo", anon.status === 401, `status ${anon.status}`);
  r = await fetch(`${BASE}/api/company/brand`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ color: "#FFFF00" }) });
  check("a colour too light for white text refused", r.status === 400);
  r = await fetch(`${BASE}/api/company/brand`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ color: "red;}" }) });
  check("a non-colour refused", r.status === 400);
  r = await fetch(`${BASE}/api/company/brand`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ color: "#1d4ed8" }) });
  check("a dark colour saved", r.status === 200 && (await C("companies").findOne({ _id: co._id })).brandColor === "#1D4ED8");
  const empX = await C("users").findOne({ _id: victim._id });
  await C("users").updateOne({ _id: empX._id }, { $set: { pw: hr.pw } });
  r = await fetch(`${BASE}/api/company/brand`, { method: "PUT", headers: { cookie: await sid(empX), "content-type": "application/json" }, body: JSON.stringify({ color: "#000000" }) });
  check("an employee can't change branding", r.status === 401 || r.status === 403, `status ${r.status}`);
  r = await fetch(`${BASE}/api/company/brand`, { method: "DELETE", headers: { cookie } });
  check("logo removed", r.status === 200 && !(await C("logos").findOne({ cid: co._id })) && !(await C("companies").findOne({ _id: co._id })).logoAt);

  console.log("\n[9] full export");
  let er = await fetch(BASE + "/api/company/export", { headers: { cookie: await sid(oldHr, false) } });
  check("export without two-step login -> 403", er.status === 403, `status ${er.status}`);
  er = await fetch(BASE + "/api/company/export", { headers: { cookie: hrSid } });
  let ex = null;
  try { ex = JSON.parse(gunzipSync(Buffer.from(await er.arrayBuffer())).toString("utf8")); } catch (e) { ex = { err: String(e) }; }
  check("export downloads as gzipped JSON", er.status === 200 && ex?.format === "layerix-export/2" && ex.collections?.users?.[0]?._id?.$oid, `status ${er.status} ${JSON.stringify(ex).slice(0, 120)}`);
  const xe = ex?.collections?.users?.find((x) => x.email === oldEmp.email);
  check("bank number and PAN readable in the export", xe?.acc === "444455556666" && xe?.pan === "ABCDE1234F", JSON.stringify(xe ?? {}).slice(0, 160));
  check("no password hashes, two-step secrets or data key", !ex?.collections?.users?.some((x) => "pw" in x || "mfa" in x) && !("dek" in (ex?.collections?.companies?.[0] ?? { dek: 1 })));
  check("only this company's records", !JSON.stringify(ex).includes("Signup E2E") && ex?.collections?.companies?.length === 1);

  console.log("\n[9b] one-click restore");
  const rs = (body, who = hrSid) => fetch(`${BASE}/api/company/restore`, { method: "POST", headers: { cookie: who, "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) }));
  const restore = async (mode, who = hrSid) => {
    const st = await rs({ step: "start", mode, files: false, company: ex.meta?.company, exportedAt: ex.exportedAt }, who);
    if (st.status !== 200) return st;
    for (const [col, docs] of Object.entries(ex.collections)) if (st.j.cols.includes(col)) await rs({ step: "docs", rid: st.j.rid, col, docs }, who);
    return rs({ step: "finish", rid: st.j.rid }, who);
  };
  r = await rs({ step: "start", mode: "merge", files: false }, await sid(oldHr, false));
  check("restore without two-step login -> 403", r.status === 403, `status ${r.status}`);
  r = await rs({ step: "start", mode: "merge", files: false }, await sid(oldEmp));
  check("an employee can't restore", r.status === 401 || r.status === 403, `status ${r.status}`);
  r = await rs({ step: "docs", rid: "0".repeat(24), col: "users", docs: [] });
  check("pieces for a restore that wasn't started here are refused", r.status === 404, `status ${r.status}`);
  const st0 = await rs({ step: "start", mode: "merge", files: false });
  r = await rs({ step: "docs", rid: st0.j.rid, col: "ratelimits", docs: [{ _id: { $oid: String(new ObjectId()) } }] });
  check("a collection that isn't company data is refused", r.status === 400, `status ${r.status}`);
  const auditsBefore = await C("audits").countDocuments({ cid: oldCid });
  // merge: a deleted employee comes back, encrypted again with the company key
  await C("users").deleteOne({ _id: oldEmp._id });
  r = await restore("merge");
  const back = await C("users").findOne({ _id: oldEmp._id });
  check("add missing only: the deleted employee is back", r.status === 200 && !!back, JSON.stringify(r.j).slice(0, 200));
  check("  PAN and bank stored encrypted again (not readable in the database)", !!back && back.acc?.startsWith("v2:") && !back.acc.includes("4444") && back.pan?.startsWith("v2:"), String(back?.acc).slice(0, 30));
  r = await get(`/api/employees/${oldEmp._id}`, hrSid);
  check("  and the app reads them", r.j.acc === "444455556666" && r.j.pan === "ABCDE1234F", JSON.stringify({ acc: r.j.acc, pan: r.j.pan }));
  check("  no password came from the file", !back?.pw);
  check("  existing people untouched (the restorer still works)", (await get("/api/employees", hrSid)).status === 200);
  // replace: something added after the backup disappears; the audit log stays; the restorer keeps their sign-in
  const late = { _id: new ObjectId(), cid: oldCid, email: "late@older-e2e.test", name: "Added Later", role: "emp", active: true, exited: false, tv: 0 };
  await C("users").insertOne(late);
  await C("users").updateOne({ _id: oldHr._id }, { $set: { pw: hr.pw } });
  r = await restore("replace");
  check("replace everything: finished", r.status === 200 && r.j.mode === "replace", JSON.stringify(r.j).slice(0, 200));
  check("  a record added after the backup is gone", !(await C("users").findOne({ _id: late._id })));
  check("  the restorer keeps their password", (await C("users").findOne({ _id: oldHr._id }))?.pw === hr.pw);
  check("  audit rows are never removed (and the restore is audited)", (await C("audits").countDocuments({ cid: oldCid })) > auditsBefore && !!(await C("audits").findOne({ cid: oldCid, a: "restore" })));
  check("  the company keeps its own data key", (await C("companies").findOne({ _id: oldCid }))?.dek === oldCo.dek);
  check("  the other company is untouched", !!(await C("companies").findOne({ _id: co._id })) && !!(await C("users").findOne({ email })));
  check("  staging is cleaned up (only the unfinished, empty start is left)", (await C("restorestage").countDocuments({ kind: "doc" })) === 0 && (await C("restorestage").countDocuments({ kind: "meta" })) === 1);
  // an edited backup file can't raise anyone's access, approve bank layouts, plant audit history or open foreign secrets
  {
    const real = ex;
    const forged = JSON.parse(JSON.stringify(real));
    const fu = forged.collections.users;
    fu.find((x) => x.email === oldEmp.email).role = "boss";
    ex = forged;
    r = await restore("merge");
    check("a record that doesn't fit its schema stops the restore (nothing changed)", r.status === 400 && /doesn't fit/.test(r.j.error ?? "") && !!(await C("users").findOne({ _id: oldEmp._id, role: "emp" })), `status ${r.status} ${r.j.error}`);
    const forged2 = JSON.parse(JSON.stringify(real));
    const u2 = forged2.collections.users;
    u2.find((x) => x.email === oldHr.email).role = "emp"; // the restorer demoting (or promoting) themselves
    Object.assign(u2.find((x) => x.email === oldHr.email), { basic: 990000, acc: "999988887777", ifsc: "EVIL0000001" }); // and raising their own pay
    const xe2 = u2.find((x) => x.email === oldEmp.email);
    xe2.evil = "planted";
    const sealed = (await C("users").findOne({ _id: oldEmp._id })).pan; // v2:<this company>:...
    xe2.pan = `v2:${co._id}:${sealed.split(":")[2]}`; // claims to be the other company's ciphertext
    const tplId = new ObjectId();
    forged2.collections.banktemplates = [...(forged2.collections.banktemplates ?? []), { _id: { $oid: String(tplId) }, cid: { $oid: String(oldCid) }, name: "Forged layout", format: "csv", columns: [{ header: "Acc", field: "acc" }], ok: true, okBy: { $oid: String(oldHr._id) }, okBn: "Someone" }];
    const payId = new ObjectId(), batchId = new ObjectId();
    forged2.collections.batches = [...(forged2.collections.batches ?? []), { _id: { $oid: String(batchId) }, cid: { $oid: String(oldCid) }, no: 999, items: [{ $oid: String(payId) }], total: 900000, ledger: true, st: "released", rby: { $oid: String(oldHr._id) } }];
    forged2.collections.payables = [...(forged2.collections.payables ?? []), { _id: { $oid: String(payId) }, cid: { $oid: String(oldCid) }, uid: { $oid: String(oldEmp._id) }, source: "expense", sourceId: { $oid: String(new ObjectId()) }, amount: 900000, status: "released", batchId: { $oid: String(batchId) }, releasedBy: { $oid: String(oldHr._id) } }];
    const auditId = new ObjectId();
    forged2.collections.audits = [...(forged2.collections.audits ?? []), { _id: { $oid: String(auditId) }, cid: { $oid: String(oldCid) }, bn: "Ghost", a: "approve", e: "payroll", sm: "Planted history", at: { $date: new Date().toISOString() } }];
    // records about the restorer: the real ones here (missing from the file) and forged ones in the file
    const oid = (x) => ({ $oid: String(x) }), own1 = { cid: oldCid, uid: oldHr._id }, ownF = { cid: oid(oldCid), uid: oid(oldHr._id) };
    const loan = { _id: new ObjectId(), ...own1, ty: "loan", st: "paid", d: { amt: 6000, emi: 1000 }, steps: [], cm: [], createdAt: new Date(), updatedAt: new Date() };
    const nov = { _id: new ObjectId(), ...own1, m: "2026-11", net: 1000, gross: 1000, pub: true, paid: false, payDate: "2026-12-01" };
    await C("reqs").insertOne(loan);
    await C("payslips").insertOne(nov);
    const absent = { _id: new ObjectId(), ...own1, d: "2026-12-01", s: "A", by: oldEmp._id };
    await C("atts").insertOne(absent);
    const sent = { _id: new ObjectId(), ...own1, source: "expense", sourceId: new ObjectId(), amount: 700, status: "released", batchId: new ObjectId(), hist: [] };
    await C("payables").insertOne(sent);
    const plant = (col, d) => { const _id = new ObjectId(); forged2.collections[col] = [...(forged2.collections[col] ?? []), { _id: oid(_id), ...d }]; return _id; };
    const revId = plant("salaryrevs", { ...ownF, eff: "2026-12", why: "Raise", arr: [{ m: "2026-11", a: 900000 }], arrTotal: 900000 });
    const fnfId = plant("fnfs", { ...ownF, m: "2026-12", st: "approved", net: 900000, lines: [{ k: "x", n: "Bonus", t: "e", a: 900000 }] });
    const decId = plant("payslips", { ...ownF, m: "2026-12", net: 900000, pub: true, paid: false });
    const nov2Id = plant("payslips", { ...ownF, m: "2026-11", net: 999999, pub: true, paid: true });
    const octId = plant("payslips", { ...ownF, m: "2026-10", net: 5000, pub: true, paid: true });
    const claimId = plant("reqs", { ...ownF, ty: "exp", st: "approved", d: { apAmt: 900000, lines: [] } });
    const loan2Id = plant("reqs", { ...ownF, ty: "loan", st: "paid", d: { amt: 100, months: 12, emi: -50000, start: "2026-12" } });
    const attId = plant("atts", { ...ownF, d: "2026-12-01", s: "P" });
    const ownPayId = plant("payables", { ...ownF, source: "expense", sourceId: oid(new ObjectId()), amount: 900000, status: "approved" });
    const empClaimId = plant("reqs", { cid: oid(oldCid), uid: oid(oldEmp._id), ty: "reimb", st: "approved", d: { amt: 5000, cat: "Travel" } });
    const empSlipId = plant("payslips", { cid: oid(oldCid), uid: oid(oldEmp._id), m: "2026-09", net: 1234, pub: true, paid: false });
    ex = forged2;
    r = await restore("replace");
    ex = real;
    check("an edited backup restores", r.status === 200, `status ${r.status} ${JSON.stringify(r.j).slice(0, 200)}`);
    check("  the restorer's own role is never taken from the file", (await C("users").findOne({ _id: oldHr._id }))?.role === "hr");
    const own = await C("users").findOne({ _id: oldHr._id });
    check("  nor their own pay or bank account", !!own && own.basic !== 990000 && !own.acc && own.ifsc !== "EVIL0000001", JSON.stringify({ basic: own?.basic, ifsc: own?.ifsc }));
    const planted1 = { salaryrevs: revId, fnfs: fnfId, payslips: { $in: [decId, nov2Id, octId] }, reqs: { $in: [claimId, loan2Id] }, atts: attId, payables: ownPayId };
    const got = [];
    for (const [c, id] of Object.entries(planted1)) if (await C(c).findOne({ _id: id })) got.push(c);
    check("  nothing about the restorer comes from the file: arrears, settlement, payslips, claims, loans, attendance, payments", !got.length, got.join(", "));
    check("  leaving their loan, payslip or absence out of the file doesn't remove it", !!(await C("reqs").findOne({ _id: loan._id, st: "paid" })) && (await C("payslips").findOne({ _id: nov._id }))?.net === 1000 && (await C("atts").findOne({ _id: absent._id }))?.s === "A");
    const sent2 = await C("payables").findOne({ _id: sent._id });
    check("  their payment in a batch the backup doesn't have is on hold", sent2?.status === "held" && !sent2.batchId && sent2.amount === 700, JSON.stringify(sent2 ?? {}).slice(0, 160));
    check("  and the result says how many were not used", r.j.own === 9, `own ${r.j.own}`);
    const hc = await C("payables").findOne({ sourceId: empClaimId });
    const hs = await C("payables").findOne({ sourceId: empSlipId });
    check("  an approved claim or published payslip without a payment record is on hold", hc?.status === "held" && hc.amount === 5000 && /backup/.test(hc.holdReason) && hs?.status === "held" && hs.amount === 1234, JSON.stringify({ hc: hc?.status, hs: hs?.status }));
    // someone else in HR adds the first one's records from the same file
    const hr2 = { _id: new ObjectId(), cid: oldCid, email: "hr2@older-e2e.test", name: "Second HR", role: "hr", active: true, exited: false, tv: 0 };
    await C("users").insertOne(hr2);
    const small = JSON.parse(JSON.stringify(real)); // an honest file: one paid payslip of the first HR
    const augId = new ObjectId();
    small.collections.payslips = [...(small.collections.payslips ?? []), { _id: oid(augId), ...ownF, m: "2026-08", net: 5000, pub: true, paid: true }];
    ex = small;
    r = await restore("merge");
    check("their own missing payslip is not added by themselves", r.status === 200 && r.j.own === 1 && !(await C("payslips").findOne({ _id: augId })), JSON.stringify(r.j).slice(0, 160));
    r = await restore("merge", await sid(hr2));
    check("  but someone else in HR can add it", r.status === 200 && r.j.own === 0 && !!(await C("payslips").findOne({ _id: augId })), JSON.stringify(r.j).slice(0, 160));
    ex = real;
    await C("users").deleteOne({ _id: hr2._id });
    const e2 = await C("users").findOne({ _id: oldEmp._id });
    check("  fields the schema doesn't know are dropped", !!e2 && !("evil" in e2));
    check("  another company's encrypted value is dropped, never opened", !!e2 && !e2.pan, String(e2?.pan).slice(0, 40));
    const tpl = await C("banktemplates").findOne({ _id: tplId });
    check("  a bank layout from the file waits for approval", !!tpl && tpl.ok === false && !tpl.okBy, JSON.stringify(tpl ?? {}).slice(0, 120));
    const fp = await C("payables").findOne({ _id: payId }), fb = await C("batches").findOne({ _id: batchId });
    check("  a released payment from the file is put on hold, out of its batch", fp?.status === "held" && !fp.batchId && !fp.releasedBy && /backup/.test(fp.holdReason ?? ""), JSON.stringify(fp ?? {}).slice(0, 160));
    check("  a released batch from the file is cancelled", fb?.st === "cancelled", JSON.stringify(fb ?? {}).slice(0, 120));
    const ar = await C("audits").findOne({ _id: auditId });
    check("  audit rows from the file are marked as imported", ar?.imp === true);
    await C("users").updateOne({ _id: oldEmp._id }, { $set: { pan: sealed } }); // put the real PAN back for later sections
    // the file has the restorer's email under another id: that id gets their own records, not roles planted for it
    const saved = await C("users").findOne({ _id: oldHr._id }), otherId = new ObjectId(), planted = new ObjectId();
    const forged3 = JSON.parse(JSON.stringify(real));
    Object.assign(forged3.collections.users.find((x) => x.email === oldHr.email), { _id: oid(otherId), email: " HR@older-e2e.test ", basic: 990000, pf: false });
    forged3.collections.userroles = [...(forged3.collections.userroles ?? []), { _id: oid(planted), cid: oid(oldCid), uid: oid(otherId), roleId: oid(new ObjectId()), scope: "company" }];
    ex = forged3;
    r = await restore("replace");
    ex = real;
    const moved = await C("users").findOne({ _id: otherId });
    check("the restorer under another id in the file: same access and pay as now, no planted role", r.status === 200 && moved?.role === "hr" && moved.email === oldHr.email && moved.basic === saved.basic && moved.pf === saved.pf && !(await C("userroles").findOne({ _id: planted })), JSON.stringify({ st: r.status, e: r.j.error, role: moved?.role, basic: moved?.basic, pf: moved?.pf }));
    check("  and their own records move with them", String((await C("reqs").findOne({ _id: loan._id }))?.uid) === String(otherId) && String((await C("payslips").findOne({ _id: nov._id }))?.uid) === String(otherId));
    // put the restorer back for later sections
    await C("users").deleteOne({ _id: otherId });
    await C("users").insertOne(saved);
    for (const c of ["userroles", "salaryrevs"]) await C(c).updateMany({ cid: oldCid, uid: otherId }, { $set: { uid: oldHr._id } });
    for (const c of ["reqs", "payslips", "payables", "atts"]) await C(c).deleteMany({ cid: oldCid, uid: { $in: [otherId, oldHr._id] } });
  }
  // --- Phase 9: two-step login required for HR, Finance and the owner -----------------------------------------------
  {
    const put = (path, b, cookie) => fetch(BASE + path, { method: "PUT", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(b) });
    const plainHr = await sid(oldHr, false), codeHr = await sid(oldHr, true), emp = await sid(oldEmp, false);
    let x = await put("/api/settings/security", { mfaRequired: true }, plainHr);
    check("required two-step login: can't be switched on without a code session", x.status === 403, `status ${x.status}`);
    x = await put("/api/settings/security", { mfaRequired: true }, codeHr);
    check("required two-step login: switched on from a code session", x.status === 200, `status ${x.status}`);
    check("  and the change is audited", !!(await C("audits").findOne({ cid: oldCid, e: "settings", sm: /required/ })));
    let g = await get("/api/employees", plainHr);
    check("HR without a code session is stopped everywhere else", g.status === 403 && /two-step/i.test(g.j.error ?? ""), `status ${g.status}`);
    g = await get("/api/auth/mfa", plainHr);
    check("  but can still open two-step set-up", g.status === 200, `status ${g.status}`);
    let pg = await fetch(BASE + "/hr", { redirect: "manual", headers: { cookie: plainHr } });
    check("  and HR pages send them to /setup-mfa", pg.status >= 300 && pg.status < 400 && /\/setup-mfa/.test(pg.headers.get("location") ?? ""), `status ${pg.status} ${pg.headers.get("location")}`);
    g = await get("/api/employees", codeHr);
    check("HR with a code session works as before", g.status === 200, `status ${g.status}`);
    g = await get("/api/me", emp);
    check("ordinary employees are not affected", g.status === 200, `status ${g.status}`);
    // an "employee" whom a custom role lets see salaries counts as staff too (by grants, not by the role field)
    const helper = { _id: new ObjectId(), cid: oldCid, email: "payroll-helper@older-e2e.test", name: "Payroll Helper", eid: "OLD2", role: "emp", active: true, exited: false, tv: 0, pw: hr.pw }; // password: Str0ng-Passw0rd!
    const helperRole = new ObjectId();
    await C("users").insertOne(helper);
    await C("roles").insertOne({ _id: helperRole, cid: oldCid, name: "Payroll helper E2E", perms: ["salary.view", "employee.view"], defaultScope: "company", system: false });
    await C("userroles").insertOne({ cid: oldCid, uid: helper._id, roleId: helperRole, scope: "company", src: "manual" });
    g = await get("/api/me", await sid(helper, false));
    check("an employee granted salaries by a custom role is stopped without a code", g.status === 403 && /two-step/i.test(g.j.error ?? ""), `status ${g.status}`);
    g = await get("/api/me", await sid(helper, true));
    check("  and works with a code session", g.status === 200, `status ${g.status}`);
    g = await get("/api/settings/security", codeHr);
    check("  and is counted as staff on the policy card", g.status === 200 && g.j.staff >= 2, JSON.stringify(g.j));
    const tok = await post("/api/auth/token", { email: helper.email, password: "Str0ng-Passw0rd!", device: { name: "E2E phone" } });
    check("  the phone app refuses them (website only) once the password is right", tok.status === 403 && /website/i.test(tok.j.error ?? ""), `status ${tok.status} ${JSON.stringify(tok.j)}`);
    x = await put("/api/settings/security", { mfaRequired: false }, codeHr);
    g = await get("/api/employees", plainHr);
    check("made optional again: HR without a code works", x.status === 200 && g.status === 200, `status ${x.status}/${g.status}`);
  }

} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
