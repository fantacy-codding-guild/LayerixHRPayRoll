// End-to-end check of Phase 8: mobile tokens and device revocation, push tokens, GPS check-in with consent and
// anti-spoofing, the biometric webhook (idempotent, replays refused), the health route.
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 CRON_SECRET=e2e-cron-secret npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:phase8          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";
import { hashPw } from "../src/lib/password.ts";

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
const IST = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString();
const today = IST().slice(0, 10);

// ---------------- seed ----------------
const cid = new ObjectId(), cidB = new ObjectId();
const OFFICE = { _id: new ObjectId(), name: "Bengaluru HQ", lat: 12.9716, lng: 77.5946, r: 150 };
await C("companies").insertMany([
  { _id: cid, name: "E2E Phase8 Co", orgV2: false, weeklyOff: [0], mail: { invite: false, published: false, approvals: false } },
  { _id: cidB, name: "E2E Other Co", orgV2: false, weeklyOff: [0], mail: { invite: false, published: false, approvals: false } },
]);
const pw = await hashPw("Phone-Passw0rd!");
const BR = { blr: { _id: new ObjectId(), cid, name: "Bengaluru", active: true }, pune: { _id: new ObjectId(), cid, name: "Pune", active: true } };
await C("branches").insertMany(Object.values(BR));
const mk = (o) => ({ _id: new ObjectId(), cid, active: true, exited: false, tv: 0, role: "emp", ...o });
const P = {
  hr: mk({ email: "hr@p8-e2e.test", name: "HR Eight", role: "hr", pw }),
  bm: mk({ email: "bm@p8-e2e.test", name: "Pune Manager", eid: "E800", doj: "2025-01-01", pw, mscope: "branch", branch: "Pune", branchId: BR.pune._id }),
  lead: mk({ email: "lead@p8-e2e.test", name: "Line Lead", eid: "E810", doj: "2025-01-01", pw, branch: "Bengaluru", branchId: BR.blr._id }),
  emp: mk({ email: "emp@p8-e2e.test", name: "Ravi Phone", eid: "E801", doj: "2025-01-01", pw, branch: "Bengaluru", branchId: BR.blr._id }),
  pune: mk({ email: "pune@p8-e2e.test", name: "Pune Person", eid: "E811", doj: "2025-01-01", pw, branch: "Pune", branchId: BR.pune._id }),
  emp2: mk({ email: "emp2@p8-e2e.test", name: "Sita Bio", eid: "E802", bioId: "77", doj: "2025-01-01", pw }),
  emp3: mk({ email: "emp3@p8-e2e.test", name: "Manual Day", eid: "E803", doj: "2025-01-01", pw }),
  other: mk({ cid: cidB, email: "x@other-e2e.test", name: "Other Co Emp", eid: "E801", doj: "2025-01-01", pw }),
};
P.emp.mgr = P.lead._id; // Ravi reports to the line lead
await C("users").insertMany(Object.values(P));

let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const sid = async (u) => `sid=${await new SignJWT({ tv: 0, n: n++, mfa: true }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret)}`;
async function call(method, path, { body, cookie, bearer, headers = {} } = {}) {
  const r = await fetch(BASE + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  console.log("\n[1] health");
  let r = await call("GET", "/api/health?live=1");
  check("liveness answers without the database", r.status === 200 && r.j.ok === true);
  r = await call("GET", "/api/health");
  check("readiness pings the database", r.status === 200 && r.j.db === "up" && typeof r.j.ms === "number", JSON.stringify(r.j));
  check("... and says nothing else", !JSON.stringify(r.j).match(/mongodb|uri|secret|host/i));

  console.log("\n[2] mobile sign-in and tokens (8.1)");
  r = await call("POST", "/api/auth/token", { body: { email: P.emp.email, password: "wrong-one-1", device: { name: "Ravi's Pixel", platform: "android" } } });
  check("wrong password -> 401", r.status === 401);
  r = await call("POST", "/api/auth/token", { body: { email: P.hr.email, password: "wrong-one-1", device: { name: "HR phone" } } });
  check("HR with a wrong password: the usual 401, nothing about the app", r.status === 401);
  r = await call("POST", "/api/auth/token", { body: { email: P.hr.email, password: "Phone-Passw0rd!", device: { name: "HR phone" } } });
  check("HR can't sign in to the phone app (website only) -> 403", r.status === 403 && /website/i.test(r.j.error ?? "") && !r.j.access, `status ${r.status}`);
  check("  and no phone was registered for HR", (await C("devices").countDocuments({ uid: P.hr._id })) === 0);
  r = await call("POST", "/api/auth/token", { body: { email: P.emp.email, password: "Phone-Passw0rd!", device: { name: "Ravi's Pixel", platform: "android" } } });
  const t1 = r.j;
  check("sign-in returns access + refresh + device", r.status === 200 && t1.access && /^[0-9a-f]{24}\.[\w-]{43}$/.test(t1.refresh) && t1.expiresIn === 900, JSON.stringify(r.j).slice(0, 120));
  const dev = await C("devices").findOne({ _id: new ObjectId(t1.deviceId) });
  check("only a hash of the refresh token is stored", dev && dev.rh && !JSON.stringify(dev).includes(t1.refresh.split(".")[1]));
  r = await call("GET", "/api/me/devices", { bearer: t1.access });
  check("the access token works (Bearer)", r.status === 200 && r.j.rows?.[0]?.current === true && r.j.rows[0].name === "Ravi's Pixel", JSON.stringify(r.j).slice(0, 160));
  r = await call("POST", "/api/auth/token/refresh", { body: { refresh: t1.refresh } });
  const t2 = r.j;
  check("refresh gives a new pair", r.status === 200 && t2.refresh !== t1.refresh && t2.deviceId === t1.deviceId);
  r = await call("POST", "/api/auth/token/refresh", { body: { refresh: t1.refresh } });
  check("the old refresh token again -> 401 (copied token)", r.status === 401);
  check("... and the device is revoked for both copies", !!(await C("devices").findOne({ _id: dev._id })).revokedAt);
  r = await call("POST", "/api/auth/token/refresh", { body: { refresh: t2.refresh } });
  check("the newer token is dead too", r.status === 401);
  await sleep(5500);
  r = await call("GET", "/api/me/devices", { bearer: t2.access });
  check("the revoked device's access token stops within seconds", r.status === 401, `status ${r.status}`);

  const t3 = (await call("POST", "/api/auth/token", { body: { email: P.emp.email, password: "Phone-Passw0rd!", device: { name: "Ravi's new phone", platform: "android" } } })).j;
  r = await call("GET", "/api/me/devices", { bearer: t3.access });
  check("works again after a fresh sign-in", r.status === 200);
  r = await call("DELETE", `/api/me/devices/${t3.deviceId}`, { cookie: await sid(P.emp2) });
  check("someone else can't sign my phone out", r.status === 404);
  r = await call("DELETE", `/api/me/devices/${t3.deviceId}`, { cookie: await sid(P.emp) });
  check("I sign my phone out from the web", r.status === 200);
  await sleep(5500);
  r = await call("GET", "/api/me/devices", { bearer: t3.access });
  check("... and it stops within seconds", r.status === 401, `status ${r.status}`);

  const t4 = (await call("POST", "/api/auth/token", { body: { email: P.emp.email, password: "Phone-Passw0rd!", device: { name: "Ravi phone 3" } } })).j;
  await C("users").updateOne({ _id: P.emp._id }, { $set: { tv: 1 } }); // "sign out everywhere" / password change
  await sleep(5500);
  r = await call("GET", "/api/me/devices", { bearer: t4.access });
  check("a password change ends phone sessions", r.status === 401);
  r = await call("POST", "/api/auth/token/refresh", { body: { refresh: t4.refresh } });
  check("... and their refresh tokens", r.status === 401);
  await C("users").updateOne({ _id: P.emp._id }, { $set: { tv: 0 } });

  console.log("\n[3] push tokens (8.2)");
  const t5 = (await call("POST", "/api/auth/token", { body: { email: P.emp.email, password: "Phone-Passw0rd!", device: { name: "Ravi phone 4" } } })).j;
  const t6 = (await call("POST", "/api/auth/token", { body: { email: P.emp2.email, password: "Phone-Passw0rd!", device: { name: "Shared phone" } } })).j;
  const FCM = "fcm-token-abcdefghijklmnopqrstuvwxyz:0123456789";
  r = await call("POST", "/api/me/device", { bearer: t5.access, body: { fcm: FCM } });
  check("register a push token", r.status === 200 && (await C("devices").findOne({ _id: new ObjectId(t5.deviceId) })).fcm === FCM);
  r = await call("POST", "/api/me/device", { bearer: t6.access, body: { fcm: FCM } });
  check("the same token on another account moves (one phone, one owner)", r.status === 200 && !(await C("devices").findOne({ _id: new ObjectId(t5.deviceId) })).fcm);
  r = await call("POST", "/api/me/device", { cookie: await sid(P.emp), body: { fcm: FCM } });
  check("a browser session can't register a push token", r.status === 400);
  r = await call("POST", "/api/me/device", { bearer: t6.access, body: { fcm: "<script>" } });
  check("garbage refused", r.status === 400);

  console.log("\n[4] GPS check-in (8.3)");
  const at = (o = {}) => ({ dir: "in", lat: 12.9717, lng: 77.5947, acc: 25, ts: Date.now(), ...o });
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at() });
  check("off until HR turns it on", r.status === 403);
  const hrC = await sid(P.hr);
  r = await call("PUT", "/api/settings/geo", { cookie: hrC, body: { on: true, keepDays: 90, maxAcc: 100 } });
  check("HR turns GPS check-in on", r.status === 200);
  r = await call("PUT", "/api/settings/geo", { cookie: await sid(P.emp), body: { on: false, keepDays: 90, maxAcc: 100 } });
  check("an employee can't change GPS settings", r.status === 403 || r.status === 401);
  const site = (o) => ({ name: OFFICE.name, lat: OFFICE.lat, lng: OFFICE.lng, r: OFFICE.r, scope: "company", ...o });
  r = await call("GET", "/api/attendance/sites", { cookie: await sid(P.emp) });
  check("an ordinary employee can't manage locations", r.status === 403);
  const bmC = await sid(P.bm), leadC = await sid(P.lead);
  r = await call("GET", "/api/attendance/sites", { cookie: bmC });
  check("a branch manager may add for their branch only", r.status === 200 && r.j.choices.length === 1 && r.j.choices[0].label === "Branch: Pune" && r.j.canPolicy === false, JSON.stringify(r.j.choices));
  const puneChoice = r.j.choices[0]; // an old-organisation manager: by name
  r = await call("POST", "/api/attendance/sites", { cookie: bmC, body: site({ name: "Pune office", scope: "company" }) });
  check("... not for the whole company", r.status === 403);
  r = await call("POST", "/api/attendance/sites", { cookie: bmC, body: site({ name: "Bengaluru by Pune mgr", scope: "branch", unitId: String(BR.blr._id) }) });
  check("... and not for another branch", r.status === 403);
  r = await call("POST", "/api/attendance/sites", { cookie: bmC, body: site({ name: "Pune by id", scope: "branch", unitId: String(BR.pune._id) }) });
  check("an old-organisation (name) manager can't claim the branch by id", r.status === 403);
  r = await call("POST", "/api/attendance/sites", { cookie: bmC, body: site({ name: "Pune office", lat: 18.5204, lng: 73.8567, r: 200, scope: "branch", unitId: puneChoice.unitId, unitName: puneChoice.name }) });
  check("branch manager adds the Pune office", r.status === 200, JSON.stringify(r.j));
  const puneSite = r.j.id;
  r = await call("GET", "/api/attendance/sites", { cookie: leadC });
  check("a line manager may add for their direct reports", r.status === 200 && r.j.choices.some((c) => c.scope === "mgr") && !r.j.choices.some((c) => c.scope === "company"), JSON.stringify(r.j.choices));
  r = await call("POST", "/api/attendance/sites", { cookie: leadC, body: site({ name: "Client site", scope: "mgr", r: 300 }) });
  check("line manager adds a client site for their reports", r.status === 200);
  r = await call("DELETE", `/api/attendance/sites/${puneSite}`, { cookie: leadC });
  check("... and can't touch the Pune office", r.status === 404);
  r = await call("POST", "/api/attendance/sites", { cookie: hrC, body: site({ r: 150 }) });
  check("HR adds a company-wide office (works with no branches at all)", r.status === 200);
  r = await call("GET", "/api/attendance/sites", { cookie: hrC });
  check("HR sees every location and the policy", r.j.sites.length === 3 && r.j.canPolicy === true);
  r = await call("GET", "/api/me/geo", { cookie: await sid(P.pune) });
  check("a Pune employee sees the company office and Pune, not the client site", JSON.stringify(r.j.sites?.sort()) === JSON.stringify([OFFICE.name, "Pune office"].sort()), JSON.stringify(r.j.sites));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at() });
  check("no consent yet -> 403", r.status === 403 && /notice/i.test(r.j.error ?? ""), JSON.stringify(r.j));
  r = await call("GET", "/api/me/geo", { bearer: t5.access });
  check("the notice, retention and location names (no coordinates)", r.j.on && r.j.notice?.length > 100 && r.j.keepDays === 90 && r.j.sites?.includes(OFFICE.name) && r.j.sites?.includes("Client site") && !r.j.sites?.includes("Pune office") && !JSON.stringify(r.j).includes("12.97"), JSON.stringify(r.j.sites));
  r = await call("POST", "/api/me/geo", { bearer: t5.access, body: { consent: true, v: 0 } });
  check("consent to an old notice version isn't recorded", r.j.consent === false);
  r = await call("POST", "/api/me/geo", { bearer: t5.access, body: { consent: true, v: 1 } });
  check("consent recorded", r.j.consent === true);
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ mock: true }) });
  check("mock location refused", r.status === 400 && /simulated/.test(r.j.error ?? ""));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ acc: 400 }) });
  check("rough fix refused", r.status === 400 && /rough/.test(r.j.error ?? ""));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ ts: Date.now() - 20 * 60_000 }) });
  check("phone clock 20 minutes off refused", r.status === 400 && /clock/.test(r.j.error ?? ""));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ lat: 12.99, lng: 77.62 }) });
  check("3 km away refused, with the distance", r.status === 400 && /m from (Bengaluru HQ|Client site)/.test(r.j.error ?? ""), JSON.stringify(r.j));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ lat: 18.5205, lng: 73.8568, ts: Date.now() }) });
  check("Ravi (Bengaluru) can't use the Pune office", r.status === 400, JSON.stringify(r.j));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at() });
  check("checked in at the office", r.status === 200 && r.j.site === OFFICE.name && r.j.dist < 30, JSON.stringify(r.j));
  let row = await C("atts").findOne({ uid: P.emp._id, d: today });
  check("today present, from GPS, coordinates rounded", row?.s === "P" && row.src === "gps" && row.gin.la === 12.9717 && row.gin.site === OFFICE.name && row.tin, JSON.stringify(row));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at() });
  check("checking in twice keeps the first time", r.status === 200 && r.j.already === true);
  r = await call("GET", `/api/attendance?m=${today.slice(0, 7)}&uid=${P.emp._id}`, { cookie: hrC });
  const seen = (r.j.att ?? []).find((a) => a.d === today);
  check("HR sees the office and distance, never coordinates", r.status === 200 && seen?.gin?.site === OFFICE.name && seen.gin.la === undefined && seen.gin.lo === undefined, JSON.stringify(seen));
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ dir: "out", lat: 28.6139, lng: 77.209 }) });
  check("a jump to Delhi minutes later refused (and audited)", r.status === 400 && !!(await C("audits").findOne({ cid, a: "checkin-refused" })), JSON.stringify(r.j));
  await C("atts").updateOne({ uid: P.emp._id, d: today }, { $set: { tin: "00:00" } }); // let check-out come after check-in
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at({ dir: "out" }) });
  check("checked out", r.status === 200 && r.j.dir === "out");
  await C("atts").insertOne({ cid, uid: P.emp._id, d: "2026-01-05", s: "P", tin: "09:00", src: "gps", gin: { la: 12.97, lo: 77.59, acc: 20, site: OFFICE.name, dist: 10, at: new Date("2026-01-05T04:00:00Z") } });
  r = await call("POST", "/api/cron/cleanup", { headers: { authorization: "Bearer e2e-cron-secret" } });
  const old = await C("atts").findOne({ uid: P.emp._id, d: "2026-01-05" });
  check("retention: coordinates older than 90 days erased, office and time kept", r.status === 200 && old.gin.la === undefined && old.gin.site === OFFICE.name && old.tin === "09:00", JSON.stringify(r.j));
  check("... today's are kept", (await C("atts").findOne({ uid: P.emp._id, d: today })).gin.la !== undefined);
  r = await call("POST", "/api/me/geo", { bearer: t5.access, body: { consent: false } });
  row = await C("atts").findOne({ uid: P.emp._id, d: today });
  check("withdrawing consent erases stored locations at once", r.j.consent === false && r.j.erased >= 1 && row.gin.la === undefined && row.gout.la === undefined && row.gin.site === OFFICE.name);
  r = await call("POST", "/api/attendance/checkin", { bearer: t5.access, body: at() });
  check("... and check-in needs consent again", r.status === 403);

  console.log("\n[5] biometric webhook (8.4)");
  r = await call("POST", "/api/settings/biometric", { cookie: hrC, body: { name: "Main gate" } });
  const KEY = r.j.key;
  check("HR creates a device key (shown once)", r.status === 200 && /^lxb_[\w-]{43}$/.test(KEY ?? ""));
  check("only its hash is stored", !JSON.stringify(await C("biokeys").findOne({ cid })).includes(KEY));
  r = await call("GET", "/api/settings/biometric", { cookie: hrC });
  check("the list shows a prefix, never the key", r.status === 200 && r.j.keys?.[0]?.pre === KEY.slice(0, 10) && !JSON.stringify(r.j).includes(KEY));
  const bio = (events, key = KEY) => call("POST", "/api/biometric/events", { headers: { "x-api-key": key }, body: { events } });
  r = await bio([{ id: "e1", code: "77", ts: new Date().toISOString() }], "lxb_" + "x".repeat(43));
  check("wrong key -> 401", r.status === 401);
  r = await call("POST", "/api/biometric/events", { body: { events: [{ id: "e1", code: "77", ts: new Date().toISOString() }] } });
  check("no key -> 401", r.status === 401);
  // punches are for yesterday: a full 09:00 to 17:30 day that is always in the past, whatever time the suite runs
  const pday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400e3).toISOString().slice(0, 10);
  const t0 = Date.parse(`${pday}T03:30:00Z`); // 09:00 IST
  const evs = [
    { id: "e1", code: "77", ts: new Date(t0).toISOString() },                   // Sita by device number -> in 09:00
    { id: "e2", code: "77", ts: Math.floor((t0 + 8.5 * 3600e3) / 1000) },        // epoch seconds -> out 17:30
    { id: "e3", code: "E803", ts: new Date(t0 + 600e3).toISOString() },          // manual day: must be kept
    { id: "e4", code: "9999", ts: new Date(t0).toISOString() },                  // nobody
    { id: "e5", code: "77", ts: new Date(Date.now() - 10 * 86400e3).toISOString() }, // 10 days old: replay
    { id: "e6", code: "77", ts: new Date(Date.now() + 3600e3).toISOString() },   // an hour ahead
  ];
  await C("atts").insertOne({ cid, uid: P.emp3._id, d: pday, s: "WFH", by: P.hr._id, bn: "HR Eight", why: "on site visit" });
  r = await bio(evs);
  check("batch counted: 2 accepted, 1 kept manual, 1 unknown, 2 refused", r.status === 200 && r.j.accepted === 2 && r.j.skipped === 1 && r.j.unknown === 1 && r.j.rejected === 2, JSON.stringify(r.j));
  const s1 = await C("atts").findOne({ uid: P.emp2._id, d: pday });
  check("first punch = in, last = out, present, from the device", s1?.tin === "09:00" && s1.tout === "17:30" && s1.s === "P" && s1.src === "bio", JSON.stringify(s1));
  check("a day HR filled is never changed", (await C("atts").findOne({ uid: P.emp3._id, d: pday })).s === "WFH");
  check("the other company's E801 is untouched (codes are per company)", !(await C("atts").findOne({ uid: P.other._id })));
  r = await bio(evs);
  check("the same events again are ignored (idempotent)", r.status === 200 && r.j.duplicate === 6 && r.j.accepted === 0, JSON.stringify(r.j));
  r = await bio([{ id: "e7", code: "77", ts: new Date(t0 + 3600e3).toISOString() }]);
  check("a punch in the middle of the day changes neither in nor out", r.j.accepted === 1 && (await C("atts").findOne({ uid: P.emp2._id, d: pday })).tin === "09:00" && (await C("atts").findOne({ uid: P.emp2._id, d: pday })).tout === "17:30");
  r = await call("GET", "/api/settings/biometric", { cookie: hrC });
  check("HR sees unknown device numbers to fix", r.j.unknownCodes?.includes("9999"));
  const kid = r.j.keys[0]._id;
  r = await call("DELETE", `/api/settings/biometric?id=${kid}`, { cookie: await sid(P.other) });
  check("another company can't revoke it", r.status === 403 || r.status === 404 || r.status === 401);
  r = await call("DELETE", `/api/settings/biometric?id=${kid}`, { cookie: hrC });
  r = await bio([{ id: "e8", code: "77", ts: new Date().toISOString() }]);
  check("a revoked key stops at once", r.status === 401);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
