// A small, clearly-labelled SAMPLE company for trying the app by hand: "Sunrise Demo Solutions (sample data)".
// Three branches (Bengaluru, Chennai, Pune), four departments, HR / branch HR / Finance / MD logins and 12 employees with
// salaries, bank details, PF / ESIC, managers, this month's attendance, holidays, and payout dates (salary on the 1st,
// reimbursements on the 15th and 30th: February moves the 30th to the 28th / 29th). Mail is off, and every email
// address ends in .test, a domain that can never receive mail.
//
//   npm run seed:demo                         dry run: shows what it would create, writes nothing
//   npm run seed:demo -- --apply              creates it (refuses if it already exists)
//   npm run seed:demo -- --remove             deletes the sample company and everything that belongs to it
//   Add --real to allow either on a database whose name doesn't end in _demo or _e2e (e.g. your live database).
//
// Nothing outside the sample company is read or changed: every record carries its own company id.
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { hashPw } from "../src/lib/password.ts";
import { enc } from "../src/lib/crypto.ts";

const args = new Set(process.argv.slice(2));
const mode = args.has("--remove") ? "remove" : args.has("--apply") ? "apply" : "dry-run";
const URI = process.env.SEED_MONGODB_URI || process.env.MONGODB_URI;
if (!URI) { console.error("MONGODB_URI is not set"); process.exit(1); }
const dbName = URI.replace(/^mongodb(\+srv)?:\/\/[^/]+\//, "").split("?")[0] || "(default)";
const safeDb = /_(demo|e2e)$/.test(dbName);
if (mode !== "dry-run" && !safeDb && !args.has("--real")) {
  console.error(`Database "${dbName}" looks like a real one. Add --real to ${mode === "remove" ? "remove the sample company from" : "add the sample company to"} it.`);
  process.exit(1);
}
await mongoose.connect(URI);
const db = mongoose.connection.db;
const C = (n) => db.collection(n);
const { ObjectId } = mongoose.Types;
const TAG = "sunrise-demo";
const existing = await C("companies").findOne({ demo: TAG });
console.log(`\n== Sample company: ${mode.toUpperCase()} on database "${dbName}" ==`);

if (mode === "remove") {
  if (!existing) { console.log("No sample company here. Nothing to remove."); await mongoose.disconnect(); process.exit(0); }
  const cid = existing._id;
  let total = 0;
  for (const { name } of await db.listCollections().toArray()) {
    if (name === "companies" || name.startsWith("system.")) continue;
    const r = await C(name).deleteMany({ cid });
    if (r.deletedCount) { total += r.deletedCount; console.log(`  ${name}: ${r.deletedCount}`); }
  }
  await C("companies").deleteOne({ _id: cid, demo: TAG });
  console.log(`Removed "${existing.name}" and ${total} record(s).`);
  await mongoose.disconnect();
  process.exit(0);
}
if (existing) { console.log(`"${existing.name}" already exists. Remove it first: npm run seed:demo -- --remove${safeDb ? "" : " --real"}`); await mongoose.disconnect(); process.exit(0); }

// ---------------- the sample company ----------------
const ist = new Date(Date.now() + 5.5 * 3600e3);
const today = ist.toISOString().slice(0, 10), M = today.slice(0, 7), Y = Number(today.slice(0, 4));
const cid = new ObjectId();
const PW = `Demo-${randomBytes(4).toString("hex")}`; // one password for every sample login, printed once below
const pw = await hashPw(PW);
const BR = [
  { key: "blr", name: "Bengaluru", code: "BLR", state: "Karnataka", address: "No. 12, 4th Cross, Indiranagar, Bengaluru (sample)", pincode: "560038" },
  { key: "maa", name: "Chennai", code: "MAA", state: "Tamil Nadu", address: "No. 7, 2nd Street, T Nagar, Chennai (sample)", pincode: "600017" },
  { key: "pnq", name: "Pune", code: "PNQ", state: "Maharashtra", address: "Office 5, Baner Road, Pune (sample)", pincode: "411045" },
];
const branches = Object.fromEntries(BR.map((b) => [b.key, { _id: new ObjectId(), cid, name: b.name, code: b.code, state: b.state, address: b.address, pincode: b.pincode, active: true, main: b.key === "blr" }]));
const DEPTS = ["Engineering", "Sales", "Operations", "Finance & HR"];

let n = 0;
const mail = (name) => `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}@sunrise-demo.test`;
const person = (name, o = {}) => ({ _id: new ObjectId(), cid, name, email: mail(name), role: "emp", active: true, exited: false, tv: 0, pw, fails: 0, phone: `98${String(45000000 + ++n * 1371).padStart(8, "0")}`, ...o });
const at = (k) => ({ branch: branches[k].name, branchId: branches[k]._id });
const pay = (basic, hra, ta, sp, o = {}) => ({ basic, hra, ta, sp, pf: true, esic: false, ...o });
const bankOf = (i) => ({ bank: ["State Bank of India", "HDFC Bank", "ICICI Bank", "Canara Bank"][i % 4], acc: enc(`5010${String(10000000 + i * 7919).padStart(8, "0")}`), ifsc: ["SBIN0001234", "HDFC0000123", "ICIC0000456", "CNRB0000789"][i % 4] });
let e = 0;
const emp = (name, o) => { e++; return person(name, { eid: `SUN${String(e).padStart(3, "0")}`, pan: `DEMO${"ABCDEFGHJK"[e % 10]}${String(1000 + e).slice(-4)}${"PQRSTUVWXY"[e % 10]}`, uan: String(101000000000 + e), aadhaar4: String(1000 + e * 37).slice(-4), ...bankOf(e), ...o }); };

const staff = {
  hr: person("Priya Raman", { role: "hr", desig: "HR Manager", dept: "Finance & HR", ...at("blr"), gender: "f" }),
  hrMaa: person("Karthik Subramanian", { role: "hr", bscope: ["Chennai"], desig: "Branch HR (Chennai)", dept: "Finance & HR", ...at("maa"), gender: "m" }),
  fin: person("Anand Mehta", { role: "fin", desig: "Finance Manager", dept: "Finance & HR", ...at("blr"), gender: "m" }),
  md: person("Lakshmi Iyer", { role: "md", desig: "Managing Director", ...at("blr"), gender: "f" }),
};
const E = {};
E.ravi = emp("Ravi Kumar", { desig: "Engineering Manager", dept: "Engineering", ...at("blr"), gender: "m", doj: "2019-06-03", dob: "1986-09-14", mscope: "branch", ...pay(60000, 24000, 3200, 12800) });
E.sneha = emp("Sneha Rao", { desig: "Senior Developer", dept: "Engineering", ...at("blr"), gender: "f", doj: "2021-02-01", dob: "1992-02-29", mgr: null, ...pay(42000, 16800, 3200, 8000) });
E.arjun = emp("Arjun Nair", { desig: "Developer", dept: "Engineering", ...at("blr"), gender: "m", doj: "2024-02-29", dob: "1998-11-02", ...pay(28000, 11200, 1600, 3200) }); // a 29 February joiner
E.divya = emp("Divya Menon", { desig: "QA Engineer", dept: "Engineering", ...at("blr"), gender: "f", doj: "2023-07-17", dob: "1996-04-21", ...pay(24000, 9600, 1600, 4800), payFreq: "semi" }); // paid twice a month
E.mohan = emp("Mohan Das", { desig: "Office Assistant", dept: "Operations", ...at("blr"), gender: "m", doj: "2022-01-10", dob: "1990-01-05", ...pay(9500, 3800, 1600, 3100, { esic: true }), esicNo: "5100123456" }); // ESIC: gross 18,000
E.selvi = emp("Selvi Murugan", { desig: "Branch Manager (Chennai)", dept: "Sales", ...at("maa"), gender: "f", doj: "2020-10-05", dob: "1985-07-30", mscope: "branch", ...pay(45000, 18000, 3200, 8800) });
E.vijay = emp("Vijay Anand", { desig: "Sales Executive", dept: "Sales", ...at("maa"), gender: "m", doj: "2022-08-22", dob: "1994-12-12", ...pay(20000, 8000, 1600, 2400) });
E.kavya = emp("Kavya Sundar", { desig: "Sales Executive", dept: "Sales", ...at("maa"), gender: "f", doj: "2025-03-03", dob: "1999-03-08", ...pay(18000, 7200, 1600, 1200), payFreq: "weekly" }); // paid weekly
E.rahul = emp("Rahul Patil", { desig: "Operations Lead (Pune)", dept: "Operations", ...at("pnq"), gender: "m", doj: "2018-04-02", dob: "1984-05-19", mscope: "branch", ...pay(38000, 15200, 3200, 7600) });
E.pooja = emp("Pooja Kulkarni", { desig: "Operations Executive", dept: "Operations", ...at("pnq"), gender: "f", doj: "2023-11-13", dob: "1997-10-10", ...pay(11000, 4400, 1600, 5000) }); // Maharashtra woman, gross 22,000: no PT
E.sameer = emp("Sameer Joshi", { desig: "Accounts Executive", dept: "Finance & HR", ...at("pnq"), gender: "m", doj: "2021-09-01", dob: "1993-08-25", ...pay(22000, 8800, 1600, 2600) });
E.neha = emp("Neha Verma", { desig: "Developer", dept: "Engineering", ...at("blr"), gender: "f", doj: "2019-01-07", dob: "1991-06-16", ...pay(36000, 14400, 3200, 6400), exited: true, lwd: `${M}-15`, exitReason: "Resigned", exitNote: "Sample: leaving this month (try the full and final settlement)" });
for (const k of ["sneha", "arjun", "divya", "mohan", "neha"]) E[k].mgr = E.ravi._id;
for (const k of ["vijay", "kavya"]) E[k].mgr = E.selvi._id;
for (const k of ["pooja", "sameer"]) E[k].mgr = E.rahul._id;
E.ravi.mgr = E.selvi.mgr = E.rahul.mgr = staff.md._id;

// this month's attendance up to today: present, with a few absences and one half day (Sunday off)
const att = [];
const days = Array.from({ length: Number(today.slice(8, 10)) }, (_, i) => `${M}-${String(i + 1).padStart(2, "0")}`);
const absent = { arjun: [5], vijay: [3, 4], pooja: [9], mohan: [11] };
for (const [k, u] of Object.entries(E)) {
  for (const d of days) {
    if (new Date(d + "T00:00:00Z").getUTCDay() === 0) continue;
    if (u.lwd && d > u.lwd) continue;
    const day = Number(d.slice(8));
    att.push({ _id: new ObjectId(), cid, uid: u._id, d, s: (absent[k] ?? []).includes(day) ? "A" : k === "sameer" && day === 2 ? "HD" : "P" });
  }
}

const company = {
  _id: cid, demo: TAG, name: "Sunrise Demo Solutions (sample data)", address: "No. 12, 4th Cross, Indiranagar, Bengaluru (sample)", state: "Karnataka", pincode: "560038",
  phone: "08000000000", gstin: "29AAAAA0000A1Z5", pan: "AAAAA0000A", tan: "BLRA00000A", pfRegNo: "KN/BNG/0000000 (sample)", esicRegNo: "00000000000000000 (sample)",
  salaryDay: 1, pfDay: 15, pfCeiling: true, adminPct: 1, epfo: false, finFlow: true, lwfAuto: false, ptAuto: true, tdsAuto: false, autoSync: true, bonusPct: 8.33, minWage: 0,
  orgV2: false, weeklyOff: [0], branches: BR.map((b) => b.name), departments: DEPTS,
  branchList: BR.map(({ name, code, state, address, pincode }) => ({ name, code, state, address, pincode })),
  holidays: [
    { d: `${Y}-12-25`, n: "Christmas", br: "" }, { d: `${Y + 1}-01-01`, n: "New Year's Day", br: "" }, { d: `${Y + 1}-01-14`, n: "Pongal", br: "Chennai" },
    { d: `${Y + 1}-01-26`, n: "Republic Day", br: "" }, { d: `${Y + 1}-03-19`, n: "Gudi Padwa", br: "Pune" },
  ].filter((h) => h.d >= `${Y}-01-01`),
  mail: { invite: false, published: false, approvals: false, escalateDays: 3 },
  policy: { claimDays: 30, billAbove: 500, loanMultiple: 3, loanMonths: 24, attDays: 2, mgrDays: 7 },
  travel: { bikeRate: 5, daFood: 300, daNoFood: 600, billAbove: 200, skipMgrUpTo: 0 },
  createdAt: new Date(), updatedAt: new Date(),
};
const schedules = [
  { _id: new ObjectId(), cid, name: "Salary", sources: ["salary"], freq: "monthly", days: [1], time: "10:00", cutoffDays: 0, remindDays: 3, scope: "all", scopeIds: [], active: true, sent: [], bn: "Sample data" },
  { _id: new ObjectId(), cid, name: "Reimbursements and claims", sources: ["reimbursement", "expense", "loan"], freq: "monthly", days: [15, 30], time: "11:00", cutoffDays: 2, remindDays: 2, scope: "all", scopeIds: [], active: true, sent: [], bn: "Sample data" },
];
const ann = [{ _id: new ObjectId(), cid, title: "Welcome to the sample company", body: "Everything here is sample data for trying Layerix. Generate this month's payslips, apply for leave, submit an expense claim, and send payroll to Finance.", by: staff.hr._id, bn: staff.hr.name, at: new Date() }];

const users = [...Object.values(staff), ...Object.values(E)];
const plan = { companies: 1, branches: BR.length, users: users.length, atts: att.length, payoutschedules: schedules.length, anns: ann.length };
console.log("Would create:", plan);
if (mode === "dry-run") { console.log("\nDry run only. Nothing was written. Re-run with --apply to create it."); await mongoose.disconnect(); process.exit(0); }

await C("companies").insertOne(company);
await C("branches").insertMany(Object.values(branches));
await C("users").insertMany(users);
if (att.length) await C("atts").insertMany(att);
await C("payoutschedules").insertMany(schedules);
await C("anns").insertMany(ann);
await C("audits").insertOne({ cid, bn: "Sample data", a: "seed", e: "company", ref: String(cid), sm: "Sample company created for testing", at: new Date() });

console.log(`\nCreated "${company.name}".`);
console.log(`\nSign in at /login with any of these (password for all: ${PW}):`);
for (const [what, u] of [["HR admin (whole company)", staff.hr], ["Branch HR (Chennai only)", staff.hrMaa], ["Finance", staff.fin], ["MD / owner", staff.md],
  ["Manager (Bengaluru)", E.ravi], ["Employee", E.sneha], ["Employee paid weekly", E.kavya], ["Employee paid twice a month", E.divya]]) console.log(`  ${what.padEnd(28)} ${u.email}`);
console.log("\nThings to try: Payroll > Generate payslips; Send to Finance (Finance confirms); Neha Verma's full and final settlement;");
console.log("apply for leave and claim expenses as an employee, approve as Ravi; payout calendar (30th becomes 28/29 Feb).");
console.log(`Remove it all later: npm run seed:demo -- --remove${safeDb ? "" : " --real"}`);
await mongoose.disconnect();
