// Phase 9: restore drill. Point it at a RESTORED copy of the database (e.g. an Atlas point-in-time restore into a new
// cluster or database) and it checks, read-only, that the copy is usable:
//   - every collection is there, with counts;
//   - every company data key opens with DATA_KEY, and encrypted fields (PAN, bank, two-step keys, storage passwords)
//     decrypt; a value that doesn't is counted, never printed;
//   - the newest audit row and payslip month, so you can see how recent the restore point is.
//
//   RESTORE_URI=<uri of the restored database> npm run restore:check
//   (DATA_KEY comes from .env.local / .env, the same key the live app uses)
//
// Writes nothing. Refuses to run against the URI in MONGODB_URI unless --allow-live is given (a dry check of live).
import mongoose from "mongoose";
import { dec, keyOf, setKeyring, unwrapKey } from "../src/lib/crypto.ts";

const URI = process.env.RESTORE_URI || "";
if (!URI) { console.error("Set RESTORE_URI to the restored database"); process.exit(1); }
if (URI === process.env.MONGODB_URI && !process.argv.includes("--allow-live")) { console.error("RESTORE_URI is the live database. Use the restored copy (or add --allow-live for a read-only check of live)."); process.exit(1); }
if (!/^[0-9a-f]{64}$/i.test(process.env.DATA_KEY || "")) { console.error("DATA_KEY must be set (64 hex characters)"); process.exit(1); }

await mongoose.connect(URI, { readPreference: "secondaryPreferred" });
const D = mongoose.connection.db;
let problems = 0;
const bad = (m) => { problems++; console.log(`  PROBLEM  ${m}`); };
const okl = (m) => console.log(`  ok       ${m}`);

console.log(`\n== Restore check: database "${D.databaseName}" ==\n\n[1] collections`);
const want = ["companies", "users", "payslips", "atts", "reqs", "audits", "payables", "batches"];
const have = new Set((await D.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
for (const c of [...have].sort()) okl(`${c}: ${await D.collection(c).estimatedDocumentCount()}`);
for (const c of want) if (!have.has(c)) bad(`collection ${c} is missing`);

console.log("\n[2] company data keys");
const ring = new Map();
const cos = await D.collection("companies").find({}, { projection: { name: 1, dek: 1 } }).toArray();
for (const c of cos) {
  if (!c.dek) continue;
  const k = unwrapKey(c.dek);
  if (k) ring.set(String(c._id), k); else bad(`company ${c._id}: its data key does not open with this DATA_KEY`);
}
setKeyring(ring);
okl(`${cos.length} companies, ${ring.size} with their own key`);

console.log("\n[3] encrypted fields");
const FIELDS = { users: ["pan", "acc", "mfa.key", "mfa.pend"], storageconfigs: ["secret"] };
const get = (o, p) => p.split(".").reduce((x, k) => (x == null ? x : x[k]), o);
for (const [col, fields] of Object.entries(FIELDS)) {
  if (!have.has(col)) continue;
  let n = 0, fails = 0, plain = 0;
  for await (const r of D.collection(col).find({ $or: fields.map((f) => ({ [f]: { $type: "string", $ne: "" } })) }, { projection: Object.fromEntries(fields.map((f) => [f, 1])) })) {
    for (const f of fields) {
      const v = get(r, f);
      if (typeof v !== "string" || !v) continue;
      n++;
      if (dec(v) !== v) continue;
      // not decrypted: either never encrypted (very old plain value) or unreadable with these keys
      if (keyOf(v) || /^[A-Za-z0-9+/]{30,}={0,2}$/.test(v)) fails++; else plain++;
    }
  }
  if (fails) bad(`${col}: ${fails} of ${n} encrypted values don't decrypt`);
  else okl(`${col}: ${n} encrypted values, all decrypt${plain ? ` (${plain} were never encrypted)` : ""}`);
}

console.log("\n[4] how recent");
const lastAudit = await D.collection("audits").find({}, { projection: { at: 1 } }).sort({ at: -1 }).limit(1).next();
const lastSlip = await D.collection("payslips").find({}, { projection: { m: 1 } }).sort({ m: -1 }).limit(1).next();
okl(`newest audit row: ${lastAudit?.at ? new Date(lastAudit.at).toISOString() : "none"}`);
okl(`newest payslip month: ${lastSlip?.m ?? "none"}`);

console.log(problems ? `\n${problems} problem(s). This copy is NOT a usable restore.` : "\nAll checks passed: this copy can be restored to.");
await mongoose.disconnect();
process.exit(problems ? 1 : 0);
