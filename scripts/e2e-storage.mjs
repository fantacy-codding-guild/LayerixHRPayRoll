// End-to-end check of per-company document storage (Layerix storage, or the company's own NAS / S3 / Microsoft 365).
// A fake NAS (WebDAV) and a fake S3 server run inside this script on 127.0.0.1, so the app server must allow private
// addresses for this test:
//   MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 ALLOW_PRIVATE_STORAGE=true npx next start -p 3100
//   npm run e2e:storage
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import http from "node:http";
import mongoose from "mongoose";
import { hashPw } from "../src/lib/password.ts";
import { codeAt, stepAt } from "../src/lib/totp.ts";

const BASE = process.env.E2E_BASE ?? "http://localhost:3100";
const URI = process.env.E2E_MONGODB_URI ?? (process.env.MONGODB_URI ?? "").replace(/\/([^/?]+)(\?|$)/, "/$1_e2e$2");
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0];
if (!dbName.endsWith("_e2e")) { console.error(`Refusing: test database must end in _e2e (got "${dbName}")`); process.exit(1); }
const keep = process.argv.includes("--keep");

// ---------------- a fake NAS (WebDAV) and S3 server ----------------
const files = new Map(), seen = [];
const nas = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    seen.push({ method: req.method, path });
    const basic = req.headers.authorization?.startsWith("Basic ");
    if (basic && req.headers.authorization !== `Basic ${Buffer.from("layerix-app:nas-pass-123").toString("base64")}`) { res.statusCode = 401; return res.end(); }
    if (req.method === "MKCOL") { res.statusCode = 201; return res.end(); }
    if (req.method === "PUT") { files.set(path, Buffer.concat(chunks)); res.statusCode = 201; return res.end(); }
    if (req.method === "GET") { if (!files.has(path)) { res.statusCode = 404; return res.end(); } return res.end(files.get(path)); }
    if (req.method === "DELETE") { res.statusCode = files.delete(path) ? 204 : 404; return res.end(); }
    res.statusCode = 400; res.end();
  });
});
await new Promise((r) => nas.listen(0, "127.0.0.1", r));
const NAS = `http://127.0.0.1:${nas.address().port}`;

await mongoose.connect(URI);
const db = mongoose.connection.db;
await db.dropDatabase();
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;
const PW = "Test-pass-2026";
const pw = await hashPw(PW);
const cid = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, pw, fails: 0, ...o });
const P = { hr: mk("HR Admin", { role: "hr" }), hr2: mk("Second Admin", { role: "hr" }), emp: mk("Staff One", { eid: "E1" }), fin: mk("Finance Lead", { role: "fin" }) };
await C("companies").insertOne({ _id: cid, name: "E2E Storage Co", weeklyOff: [0], mail: { invite: false, published: false, approvals: false }, travel: { bikeRate: 5, daFood: 300, daNoFood: 600 } });
await C("users").insertMany(Object.values(P));

const jar = new Map();
async function call(who, method, path, body) {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE + path, { method, headers: { ...(jar.get(who) ? { cookie: `sid=${jar.get(who)}` } : {}), ...(body && !isForm ? { "content-type": "application/json" } : {}) }, body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const set = r.headers.getSetCookie?.().find((c) => c.startsWith("sid="));
  if (set && who) jar.set(who, set.slice(4).split(";")[0]);
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {}, buf: ct.includes("json") ? null : Buffer.from(await r.arrayBuffer()) };
}
const login = (who) => call(who, "POST", "/api/auth/login", { email: P[who].email, password: PW });
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const PNG = (n) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, n]);
async function receipt(tag) {
  const cats = (await call("emp", "GET", "/api/expenses")).j.categories;
  const other = cats.find((c) => c.key === "other")._id;
  const day = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  const line = (await call("emp", "POST", "/api/expenses/lines", { catId: other, date: day, amount: 100, reason: `Parking for ${tag}` })).j.id;
  const f = new FormData(); f.append("lineId", line); f.append("file", new Blob([PNG(tag.length)], { type: "image/png" }), `${tag}.png`);
  return (await call("emp", "POST", "/api/expenses/receipts", f)).j.id;
}
const NAS_CFG = { provider: "webdav", settings: { url: `${NAS}/LayerixHR`, user: "layerix-app" }, secret: "nas-pass-123" };

try {
  await login("hr"); await login("emp");
  console.log("\n[1] Default: Layerix storage");
  let r = await call("hr", "GET", "/api/file-storage");
  check("a new company uses Layerix storage", r.status === 200 && r.j.provider === "layerix", JSON.stringify(r.j).slice(0, 120));
  check("an employee can't open storage settings", (await call("emp", "GET", "/api/file-storage")).status === 403);
  const r1 = await receipt("first");
  const sf1 = await C("storedfiles").findOne({ _id: new ObjectId(r1) });
  check("a receipt goes to Layerix storage and is metered for billing", sf1?.store === "layerix" && sf1.size === 13, JSON.stringify(sf1));
  r = await call("hr", "GET", "/api/file-storage");
  check("usage shows on the settings page", r.j.usage?.layerix?.files === 1 && r.j.usage.layerix.bytes === 13, JSON.stringify(r.j.usage));

  console.log("\n[2] Connecting the company's NAS");
  r = await call("hr", "POST", "/api/file-storage/test", { ...NAS_CFG, secret: "wrong" });
  check("a wrong NAS password fails the test with a clear message", r.status === 400 && /refused the user name or password/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call("hr", "POST", "/api/file-storage/test", { ...NAS_CFG, settings: { ...NAS_CFG.settings, url: "http://169.254.169.254/latest" } });
  check("the cloud metadata address is refused, even when self-hosted", r.status === 400 && /isn't allowed/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call("hr", "POST", "/api/file-storage/test", NAS_CFG);
  check("the right details pass: a test file is written, read back and deleted", r.status === 200 && r.j.ok && seen.some((s) => s.method === "DELETE" && s.path.includes("_connection-test")), `${r.status} ${r.j.error ?? ""}`);
  check("...and the test leaves nothing behind", ![...files.keys()].some((k) => k.includes("_connection-test")));
  check("testing saves nothing", (await C("storageconfigs").countDocuments({ cid })) === 0);
  r = await call("hr", "PUT", "/api/file-storage", NAS_CFG);
  check("switching storage needs a two-step-login session", r.status === 403 && /two-step/i.test(r.j.error), `${r.status} ${r.j.error}`);
  // HR turns on two-step login (this session then counts as two-step)
  const key = (await call("hr", "POST", "/api/auth/mfa/setup", { password: PW })).j.key;
  await call("hr", "POST", "/api/auth/mfa/enable", { code: codeAt(key, stepAt()) });
  r = await call("hr", "PUT", "/api/file-storage", NAS_CFG);
  check("with two-step login, the NAS becomes the company's store", r.status === 200, `${r.status} ${r.j.error}`);
  const cfg = await C("storageconfigs").findOne({ cid, active: true });
  check("the NAS password is stored encrypted", cfg?.provider === "webdav" && cfg.secret && cfg.secret !== "nas-pass-123" && !JSON.stringify(cfg.settings).includes("nas-pass"), JSON.stringify(cfg?.settings));
  r = await call("hr", "GET", "/api/file-storage");
  check("the settings page never gets the password back", r.j.provider === "webdav" && r.j.hasSecret === true && !JSON.stringify(r.j).includes("nas-pass"), JSON.stringify(r.j).slice(0, 200));
  r = await call("hr", "POST", "/api/file-storage/test", { provider: "webdav", settings: NAS_CFG.settings });
  check("re-testing with the password left blank uses the saved one", r.status === 200, `${r.status} ${r.j.error}`);
  const before = seen.length;
  r = await call("hr", "POST", "/api/file-storage/test", { provider: "webdav", settings: { ...NAS_CFG.settings, url: `${NAS}/AttackerFolder` } });
  check("a changed address with the password left blank is refused: the saved password is never sent anywhere new", r.status === 400 && /enter the password again/i.test(r.j.error) && seen.length === before, `${r.status} ${r.j.error}`);
  await login("hr2"); // another company-wide admin, without two-step login
  r = await call("hr2", "POST", "/api/file-storage/test", { provider: "webdav", settings: NAS_CFG.settings });
  check("an admin without a two-step session can't use the saved password", r.status === 403 && /two-step/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call("emp", "POST", "/api/file-storage/test", { provider: "webdav", settings: NAS_CFG.settings });
  check("an employee can't use the saved password either", r.status === 403, `${r.status}`);

  console.log("\n[3] Files go to the NAS; old files still open");
  const r2 = await receipt("second");
  const sf2 = await C("storedfiles").findOne({ _id: new ObjectId(r2) });
  check("a new receipt is saved on the company's NAS, not in Layerix storage", sf2?.store === "webdav" && files.has(`/LayerixHR/${sf2.key}`) && !(await C("receipts.files").findOne({ _id: sf2._id })), JSON.stringify(sf2));
  r = await call("emp", "GET", `/api/expenses/receipts/${r2}`);
  check("the employee opens it: Layerix fetches it from the NAS", r.status === 200 && r.buf?.length === 13 && r.buf[12] === 6, `${r.status} ${r.buf?.length}`);
  r = await call("emp", "GET", `/api/expenses/receipts/${r1}`);
  check("the receipt saved before the switch still opens from Layerix storage", r.status === 200 && r.buf?.length === 13 && r.buf[12] === 5, `${r.status}`);
  r = await call("emp", "DELETE", `/api/expenses/receipts/${r2}`);
  check("removing a draft receipt removes it from the NAS too", r.status === 200 && !files.has(`/LayerixHR/${sf2.key}`), `${r.status}`);

  console.log("\n[4] S3-compatible bucket, and back to Layerix");
  r = await call("hr", "PUT", "/api/file-storage", { provider: "s3", settings: { endpoint: NAS, region: "auto", bucket: "hr-files", accessKey: "AKTEST", pathStyle: true }, secret: "s3-secret-key" });
  check("an S3-compatible bucket can be the store", r.status === 200, `${r.status} ${r.j.error}`);
  const r3 = await receipt("third");
  const sf3 = await C("storedfiles").findOne({ _id: new ObjectId(r3) });
  check("a receipt lands in the bucket", sf3?.store === "s3" && files.has(`/hr-files/${sf3.key}`), JSON.stringify(sf3));
  r = await call("hr", "PUT", "/api/file-storage", { provider: "layerix", settings: {} });
  check("switching back to Layerix storage works", r.status === 200 && (await C("storageconfigs").countDocuments({ cid, active: true })) === 1);
  r = await call("emp", "GET", `/api/expenses/receipts/${r3}`);
  check("the bucket's receipt still opens after switching away", r.status === 200 && r.buf?.[12] === 5, `${r.status}`);
  check("every switch is in the audit log", (await C("audits").countDocuments({ cid, a: "storage" })) === 3);

  console.log("\n[5] Finance proposes, HR approves exactly what it saw");
  await login("fin");
  const fkey = (await call("fin", "POST", "/api/auth/mfa/setup", { password: PW })).j.key;
  await call("fin", "POST", "/api/auth/mfa/enable", { code: codeAt(fkey, stepAt()) });
  const at = (folder) => ({ ...NAS_CFG, settings: { ...NAS_CFG.settings, url: `${NAS}/${folder}` } });
  r = await call("fin", "PUT", "/api/file-storage", at("FinanceA"));
  check("Finance's storage change becomes a proposal, not the store", r.status === 200 && r.j.pending === true && (await C("storageconfigs").findOne({ cid, active: true }))?.provider === "layerix", `${r.status} ${r.j.error ?? ""}`);
  const idA = (await call("hr", "GET", "/api/file-storage")).j.pending?.id;
  r = await call("fin", "PUT", "/api/file-storage", at("FinanceB"));
  const idB = (await call("hr", "GET", "/api/file-storage")).j.pending?.id;
  check("a second proposal replaces the first (new id)", r.status === 200 && idA && idB && idA !== idB, `${idA} ${idB}`);
  r = await call("hr", "POST", "/api/file-storage/pending", { approve: true, id: idA });
  check("approving the proposal HR looked at earlier is refused once it was replaced", r.status === 409 && (await C("storageconfigs").findOne({ cid, active: true }))?.provider === "layerix", `${r.status} ${r.j.error ?? ""}`);
  r = await call("hr", "POST", "/api/file-storage/pending", { approve: true });
  check("approving without naming the proposal is refused", r.status === 400, `${r.status}`);
  r = await call("fin", "POST", "/api/file-storage/pending", { approve: true, id: idB });
  check("Finance can't approve its own proposal", r.status === 403, `${r.status}`);
  r = await call("hr", "POST", "/api/file-storage/pending", { approve: true, id: idB });
  const act = await C("storageconfigs").findOne({ cid, active: true });
  check("HR approves the current proposal: it becomes the store", r.status === 200 && act?.provider === "webdav" && act.settings.url.endsWith("/FinanceB"), `${r.status} ${r.j.error ?? ""} ${act?.settings?.url}`);
  r = await call("hr", "POST", "/api/file-storage/pending", { approve: true, id: idB });
  check("approving it twice is refused", r.status === 409, `${r.status}`);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  nas.close();
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
