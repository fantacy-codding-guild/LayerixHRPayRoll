// Phase 7.4 migration: a data key per company (envelope encryption).
//
//   npm run migrate:keys              dry run (default): counts what would change, writes nothing
//   npm run migrate:keys -- --apply   gives every company its own key and re-encrypts the older DATA_KEY values with it
//   npm run migrate:keys -- --rotate  re-wraps every company key with NEW_DATA_KEY (set it in the environment). The data
//                                     itself is untouched. Afterwards put the NEW_DATA_KEY value in DATA_KEY and restart.
//
// Safe to run twice. Each value is replaced only if it is still the one that was read, so an edit made while this runs
// is never overwritten. A value that doesn't decrypt (corrupt, or never encrypted) is counted and left alone.
// Needs MONGODB_URI and DATA_KEY (read from .env.local or .env by the npm script).
import mongoose from "mongoose";
import { dec, enc, keyOf, newKey, setKeyring, unwrapKey, wrapKey } from "../src/lib/crypto.ts";

const args = new Set(process.argv.slice(2));
const mode = args.has("--rotate") ? "rotate" : args.has("--apply") ? "apply" : "dry-run";
if (!process.env.MONGODB_URI) { console.error("MONGODB_URI is not set"); process.exit(1); }
if (!/^[0-9a-f]{64}$/i.test(process.env.DATA_KEY || "")) { console.error("DATA_KEY must be 64 hex characters"); process.exit(1); }
await mongoose.connect(process.env.MONGODB_URI);
const D = mongoose.connection.db;
const Companies = D.collection("companies");
// every field that holds an encrypted value, by collection
const FIELDS = { users: ["pan", "acc", "mfa.key", "mfa.pend"], storageconfigs: ["secret"] };
const get = (o, path) => path.split(".").reduce((x, k) => (x == null ? x : x[k]), o);

console.log(`\n== Company data keys: ${mode.toUpperCase()} ==`);

async function loadRing() {
  const ring = new Map(), bad = [];
  for await (const c of Companies.find({ dek: { $type: "string" } }, { projection: { dek: 1 } })) {
    const k = unwrapKey(c.dek);
    if (k) ring.set(String(c._id), k); else bad.push(String(c._id));
  }
  setKeyring(ring);
  return { ring, bad };
}

if (mode === "rotate") {
  const next = process.env.NEW_DATA_KEY || "";
  if (!/^[0-9a-f]{64}$/i.test(next)) { console.error("Set NEW_DATA_KEY to 64 hex characters (e.g. openssl rand -hex 32)"); process.exit(1); }
  if (next.toLowerCase() === process.env.DATA_KEY.toLowerCase()) { console.error("NEW_DATA_KEY is the same as DATA_KEY"); process.exit(1); }
  const { ring, bad } = await loadRing();
  if (bad.length) { console.error(`Refused: ${bad.length} company key(s) don't open with DATA_KEY: ${bad.join(", ")}`); process.exit(1); }
  // values still in the older DATA_KEY format would become unreadable under the new key
  let legacy = 0;
  for (const [col, fields] of Object.entries(FIELDS))
    for await (const r of D.collection(col).find({ $or: fields.map((f) => ({ [f]: { $type: "string", $not: /^v2:/ } })) }, { projection: Object.fromEntries(fields.map((f) => [f, 1])) }))
      for (const f of fields) { const v = get(r, f); if (typeof v === "string" && v && dec(v) !== v) legacy++; }
  if (legacy) { console.error(`Refused: ${legacy} value(s) are still sealed with DATA_KEY directly. Run --apply first.`); process.exit(1); }
  const nk = Buffer.from(next, "hex");
  let n = 0;
  for (const [cid, k] of ring) {
    const cur = await Companies.findOne({ _id: new mongoose.Types.ObjectId(cid) }, { projection: { dek: 1 } });
    const r = await Companies.updateOne({ _id: cur._id, dek: cur.dek }, { $set: { dek: wrapKey(k, nk), dekOld: cur.dek, dekAt: new Date() } });
    n += r.modifiedCount;
  }
  console.log(`Re-wrapped ${n} of ${ring.size} company keys with NEW_DATA_KEY.`);
  console.log("Now: set DATA_KEY to the NEW_DATA_KEY value everywhere the app runs, restart it, and keep the old key until you've checked sign-in and payslips.");
  console.log("Each company keeps its previous wrapped key in `dekOld` for rollback; remove it once you're satisfied.");
  await mongoose.disconnect();
  process.exit(0);
}

// ---- dry run / apply ----
const noKey = await Companies.countDocuments({ dek: { $exists: false } });
console.log(`companies: ${await Companies.countDocuments()} total, ${noKey} without a data key`);
if (mode === "apply" && noKey) {
  let made = 0;
  for await (const c of Companies.find({ dek: { $exists: false } }, { projection: { _id: 1 } })) {
    const r = await Companies.updateOne({ _id: c._id, dek: { $exists: false } }, { $set: { dek: wrapKey(newKey()), dekAt: new Date() } });
    made += r.modifiedCount;
  }
  console.log(`  gave ${made} companies a key`);
}
const { ring, bad } = await loadRing();
if (bad.length) console.warn(`  WARNING: ${bad.length} company key(s) don't open with this DATA_KEY: ${bad.join(", ")}`);

for (const [col, fields] of Object.entries(FIELDS)) {
  const C = D.collection(col);
  const t = { company: 0, legacy: 0, moved: 0, raced: 0, unreadable: 0, noCompany: 0 };
  const proj = Object.fromEntries([...fields, "cid"].map((f) => [f, 1]));
  for await (const r of C.find({ $or: fields.map((f) => ({ [f]: { $type: "string", $ne: "" } })) }, { projection: proj })) {
    const cid = r.cid ? String(r.cid) : "";
    for (const f of fields) {
      const v = get(r, f);
      if (typeof v !== "string" || !v) continue;
      if (keyOf(v)) { t.company++; continue; }
      const plain = dec(v);
      if (plain === v) { t.unreadable++; continue; }
      t.legacy++;
      if (!cid || !ring.has(cid)) { t.noCompany++; continue; }
      if (mode !== "apply") continue;
      const nv = enc(plain, cid);
      if (dec(nv) !== plain) throw new Error(`Round-trip check failed on ${col} ${r._id}`);
      const u = await C.updateOne({ _id: r._id, [f]: v }, { $set: { [f]: nv } });
      if (u.modifiedCount) t.moved++; else t.raced++;
    }
  }
  console.log(`${col}: ${t.company} on company keys, ${t.legacy} on DATA_KEY${mode === "apply" ? ` (${t.moved} moved, ${t.raced} changed meanwhile, left alone)` : ""}` +
    `${t.noCompany ? `, ${t.noCompany} without a usable company key` : ""}${t.unreadable ? `, ${t.unreadable} unreadable or never encrypted (left alone)` : ""}`);
}
if (mode !== "apply") console.log("\nDry run only. Nothing was written. Re-run with --apply to migrate.");
else console.log("\nDone. Restart the app so every server loads the keys (they also reload by themselves within a minute).");
await mongoose.disconnect();
