// Phase 5 (F25) migration: weekly / twice-monthly pay periods.
//
//   npm run migrate:periods              dry run (default): shows the payslip indexes, writes nothing
//   npm run migrate:periods -- --apply   drops the old one-payslip-per-month unique index { uid, m } and builds { uid, m, ps }
//   npm run migrate:periods -- --rollback  restores { uid, m } (refuses while any month has more than one payslip per person)
//
// Monthly payslips are untouched: they simply have no `ps`. Needs MONGODB_URI (read from .env.local or .env by the npm script).
import mongoose from "mongoose";

const args = new Set(process.argv.slice(2));
const mode = args.has("--rollback") ? "rollback" : args.has("--apply") ? "apply" : "dry-run";
if (!process.env.MONGODB_URI) { console.error("MONGODB_URI is not set"); process.exit(1); }
await mongoose.connect(process.env.MONGODB_URI);
const Slips = mongoose.connection.db.collection("payslips");
const idx = await Slips.indexes().catch(() => []);
const has = (name) => idx.some((i) => i.name === name);
console.log(`\n== Pay-period migration: ${mode.toUpperCase()} ==`);
console.log("payslip indexes:", idx.map((i) => `${i.name}${i.unique ? " (unique)" : ""}`).join(", ") || "none");

if (mode === "apply") {
  if (!has("uid_1_m_1_ps_1")) await Slips.createIndex({ uid: 1, m: 1, ps: 1 }, { unique: true });
  if (has("uid_1_m_1")) await Slips.dropIndex("uid_1_m_1");
  console.log("Done: one payslip per person per pay period.");
} else if (mode === "rollback") {
  const many = await Slips.aggregate([{ $group: { _id: { uid: "$uid", m: "$m" }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $limit: 1 }]).toArray();
  if (many.length) { console.error("Refused: some people have more than one payslip in a month (pay periods in use)."); process.exitCode = 1; }
  else { if (!has("uid_1_m_1")) await Slips.createIndex({ uid: 1, m: 1 }, { unique: true }); console.log("Done: back to one payslip per person per month."); }
} else {
  console.log(has("uid_1_m_1") ? "The old { uid, m } index is present: weekly / twice-monthly payslips cannot be generated until --apply." : "Already migrated.");
  console.log("\nDry run only. Nothing was written. Re-run with --apply to migrate.");
}
await mongoose.disconnect();
