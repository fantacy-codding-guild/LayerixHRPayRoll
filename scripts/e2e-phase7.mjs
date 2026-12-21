// End-to-end check of Phase 7 (so far): email-verified signup with CAPTCHA (7.3) and per-company data keys (7.4).
//
//   1. build, then start the app on the test database with mail off, open signup and Cloudflare's always-pass test key:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 SIGNUP_OPEN=true \
//          TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA PLATFORM_ADMINS=ops@platform-e2e.test \
//          CRON_SECRET=e2e-cron-secret COMPANY_KEYS=on npx next start -p 3100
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

// an existing company with an older-format (DATA_KEY) bank number, no company key yet
const oldCid = new ObjectId();
await C("companies").insertOne({ _id: oldCid, name: "E2E Older Co", orgV2: false, weeklyOff: [0], mail: { invite: false, published: false, approvals: false } });
const oldHr = { _id: new ObjectId(), cid: oldCid, email: "hr@older-e2e.test", name: "Older HR", role: "hr", active: true, exited: false, tv: 0 };
const ops = { _id: new ObjectId(), cid: oldCid, email: "ops@platform-e2e.test", name: "Platform Ops", role: "hr", active: true, exited: false, tv: 0 };
const oldEmp = { _id: new ObjectId(), cid: oldCid, email: "emp@older-e2e.test", name: "Older Emp", eid: "OLD1", role: "emp", active: true, exited: false, tv: 0,
  basic: 20000, hra: 8000, doj: "2025-01-01", bank: "SBI", ifsc: "SBIN0000001", acc: enc("111122223333"), pan: enc("ABCDE1234F") };
await C("users").insertMany([oldHr, oldEmp, ops]);

const form = (email, extra = {}) => ({ name: "Signup E2E Pvt Ltd", hrName: "Asha Signup", email, password: "Str0ng-Passw0rd!", state: "Karnataka", captcha: "XXXX.DUMMY.TOKEN.XXXX", ...extra });

try {
  console.log("\n[1] signup gate");
  let r = await get("/api/auth/signup");
  check("open with SIGNUP_OPEN=true and a CAPTCHA configured", r.status === 200 && r.j.open === true && r.j.captcha === true, JSON.stringify(r.j));

  console.log("\n[2] step 1: refusals");
  r = await post("/api/auth/signup", form("a@signup-e2e.test", { captcha: undefined }));
  check("no CAPTCHA token -> 400", r.status === 400, JSON.stringify(r.j));
  r = await post("/api/auth/signup", form("someone@mailinator.com"));
  check("disposable inbox -> 400", r.status === 400 && /temporary/i.test(r.j.error ?? ""), JSON.stringify(r.j));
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
  check("the same code again -> 400", r.status === 400);
  check("the new company has its own data key, never sent out", typeof co?.dek === "string" && co.dek.length > 40);
  r = await get("/api/company", cookie);
  check("company settings don't include the key", r.status !== 200 || !JSON.stringify(r.j).includes(co.dek), `status ${r.status}`);
  check("audit row written", !!(await C("audits").findOne({ cid: co._id, act: "signup" })) || !!(await C("audits").findOne({ cid: co._id })));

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
  check("a new company starts with no logo and the default colour", r.status === 200 && r.j.logo === null && r.j.color === "#005F6A" && r.j.custom === false, JSON.stringify(r.j));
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

  console.log("\n[9] platform console (7.8)");
  const opsSid = await sid(ops);
  r = await get("/api/platform/companies", hrSid);
  check("an ordinary HR admin gets 404", r.status === 404, `status ${r.status}`);
  r = await get("/api/platform/companies", await sid(ops, false));
  check("an operator without two-step login gets 403", r.status === 403, `status ${r.status}`);
  r = await get("/api/platform/companies", opsSid);
  const rowNew = r.j.rows?.find((x) => x.id === String(co._id));
  check("operator sees every company with sizes", r.status === 200 && r.j.rows.length === 2 && rowNew?.contact === email, JSON.stringify(r.j).slice(0, 200));
  const rowOld = r.j.rows?.find((x) => x.id === String(oldCid));
  check("seats counted on the server (1 employee each; admins aren't seats)", rowOld?.seats === 1 && rowNew?.seats === 1, JSON.stringify({ old: rowOld?.seats, new: rowNew?.seats }));
  check("this month's usage recorded", !!(await C("usages").findOne({ cid: oldCid, seats: 1 })));
  check("... and no employee data", !/444455556666|ABCDE1234F|"pan"|"acc"/.test(JSON.stringify(r.j)));
  check("the view is logged", !!(await C("platformaudits").findOne({ act: "list", email: ops.email })));
  const pf = (id, body, who = opsSid) => fetch(`${BASE}/api/platform/companies/${id}`, { method: "POST", headers: { cookie: who, "content-type": "application/json" }, body: JSON.stringify(body) });
  r = await pf(co._id, { action: "suspend", reason: "no" });
  check("suspend needs a real reason", r.status === 400);
  r = await pf(oldCid, { action: "suspend", reason: "testing self" });
  check("an operator can't suspend their own company", r.status === 400);
  r = await pf(co._id, { action: "suspend", reason: "Unpaid invoice (e2e)" }, hrSid);
  check("an ordinary HR admin can't suspend anyone", r.status === 404);
  r = await pf(co._id, { action: "suspend", reason: "Unpaid invoice (e2e)" });
  check("operator suspends the company", r.status === 200);
  const hrDoc = await C("users").findOne({ email });
  r = await get("/api/company/brand", await sid(hrDoc));
  check("its people are signed out", r.status === 401, `status ${r.status}`);
  r = await post("/api/auth/login", { email, password: "Str0ng-Passw0rd!" });
  check("signing in says the account is suspended", r.status === 403 && /suspended/i.test(r.j.error ?? ""), JSON.stringify(r.j));
  r = await post("/api/auth/login", { email, password: "wrong-password-1" });
  check("... but only after the right password (wrong one: the usual 401)", r.status === 401);
  check("the company's own audit log shows it", !!(await C("audits").findOne({ cid: co._id, a: "suspend", bn: /Platform support/ })));
  r = await pf(co._id, { action: "resume", reason: "Paid (e2e)" });
  r = await get("/api/company/brand", await sid(hrDoc));
  check("resumed: they can work again", r.status === 200, `status ${r.status}`);
  r = await pf(co._id, { action: "purge", reason: "should not work" });
  check("an operator can't delete a company that didn't ask", r.status === 409);

  console.log("\n[10] export and deletion (7.9)");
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
  const del = (method, body, who) => fetch(`${BASE}/api/company/deletion`, { method, headers: { cookie: who, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const newSid = await sid(hrDoc);
  r = await del("POST", { confirm: "Wrong name" }, newSid);
  check("deletion needs the exact company name", r.status === 400);
  r = await del("POST", { confirm: "signup e2e pvt ltd" }, await sid(hrDoc, false));
  check("deletion needs two-step login", r.status === 403);
  r = await del("POST", { confirm: "signup e2e pvt ltd" }, newSid);
  const dj = await r.json().catch(() => ({}));
  const days = (new Date(dj.due) - Date.now()) / 86400e3;
  check("deletion scheduled 30 days out", r.status === 200 && days > 29.9 && days < 30.1, JSON.stringify(dj));
  r = await del("POST", { confirm: "signup e2e pvt ltd" }, newSid);
  check("asking twice -> 409", r.status === 409);
  r = await del("DELETE", null, newSid);
  check("cancelled", r.status === 200 && !(await C("companies").findOne({ _id: co._id })).deletion);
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
    x = await put("/api/settings/security", { mfaRequired: false }, codeHr);
    g = await get("/api/employees", plainHr);
    check("made optional again: HR without a code works", x.status === 200 && g.status === 200, `status ${x.status}/${g.status}`);
  }

  r = await pf(co._id, { action: "hold", reason: "Tax inquiry (e2e)" });
  check("operator puts the company on legal hold", r.status === 200);
  r = await del("POST", { confirm: "Signup E2E Pvt Ltd" }, newSid);
  check("on legal hold: deletion can't be scheduled", r.status === 409, `status ${r.status}`);
  await C("companies").updateOne({ _id: co._id }, { $set: { deletion: { at: new Date(), bn: "x", due: new Date(Date.now() - 1000) } } });
  r = await pf(co._id, { action: "purge", reason: "Should be blocked by the hold" });
  check("on legal hold: a due deletion is blocked too", r.status === 409, `status ${r.status}`);
  await C("companies").updateOne({ _id: co._id }, { $unset: { deletion: 1 } });
  r = await pf(co._id, { action: "release", reason: "Inquiry closed (e2e)" });
  check("hold released", r.status === 200 && !(await C("companies").findOne({ _id: co._id })).legalHold);
  await del("POST", { confirm: "Signup E2E Pvt Ltd" }, newSid);
  await C("companies").updateOne({ _id: co._id }, { $set: { "deletion.due": new Date(Date.now() - 1000) } });
  await C("logos").insertOne({ cid: co._id, type: "image/png", data: png(64, 32) });
  r = await fetch(BASE + "/api/cron/purge", { method: "POST" });
  check("purge scheduler needs the cron secret", r.status === 401 || r.status === 503, `status ${r.status}`);
  r = await pf(co._id, { action: "purge", reason: "Their 30 days are over (e2e)" });
  const pj = await r.json().catch(() => ({}));
  check("operator deletes the company once it is due", r.status === 200 && pj.counts?.companies === 1, JSON.stringify(pj));
  const left = await Promise.all(["users", "logos", "audits", "companies"].map((c) => C(c).countDocuments(c === "companies" ? { _id: co._id } : { cid: co._id })));
  check("nothing of it is left (people, logo, audit log, company and its key)", left.every((x) => x === 0), left.join(","));
  check("the other company is untouched", !!(await C("companies").findOne({ _id: oldCid })) && (await C("users").countDocuments({ cid: oldCid })) === 3);
  check("the operator log keeps the deletion", !!(await C("platformaudits").findOne({ act: "purge", cid: co._id })));
  r = await fetch(BASE + "/api/cron/purge", { method: "POST", headers: { authorization: "Bearer e2e-cron-secret" } });
  check("purge scheduler runs with the secret (nothing left to do)", r.status === 200 && (await r.json()).purged === 0);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
