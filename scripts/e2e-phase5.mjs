// End-to-end check of the rest of Phase 5: LWF and EPFO charges, weekly / twice-monthly pay periods (and their database
// migration), salary revisions with arrears, full and final settlement, the new reports, TDS challans, the pre-payroll
// check and employee documents.
//
//   1. build, then start the app on the test database with mail off:
//        MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. E2E_MONGODB_URI=<.../payroll_e2e> npm run e2e:phase5          (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { execFileSync } from "node:child_process";
import { hashPw } from "../src/lib/password.ts";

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

// months are relative to today (the app checks revision windows against the clock)
const ist = new Date(Date.now() + 5.5 * 3600e3).toISOString();
const M = ist.slice(0, 7);
const addM = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const PM = addM(M, -1);
const days = (m) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };

// ---------------- seed ----------------
const PW = "Test-pass-2026";
const pw = await hashPw(PW);
const cid = new ObjectId();
const B = { blr: { _id: new ObjectId(), cid, name: "Bengaluru", state: "Karnataka", active: true }, ggn: { _id: new ObjectId(), cid, name: "Gurugram", state: "Haryana", active: true } };
const S30 = { basic: 20000, hra: 8000, ta: 1600, sp: 400, pf: true, esic: false }; // Rs 30,000 a month
// PF wages this month: the Rs 20,000 basic, capped at Rs 15,000 until the ceiling rose to Rs 25,000 (October 2026 on)
const PFW = M >= "2026-10" ? 20000 : 15000, PF12 = PFW * 0.12, EPFO = PFW * 0.005;
let n = 0;
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, pw, fails: 0,
  doj: "2025-01-01", uan: String(100000000000 + ++n), branchId: B.blr._id, branch: B.blr.name, ...o });
const P = {
  hrA: mk("HR Asha", { role: "hr", uan: undefined }),
  hrB: mk("HR Bala", { role: "hr", uan: undefined }),
  ka: mk("Kiran Monthly", { eid: "E01", ...S30 }),
  semi: mk("Sita Semi", { eid: "E02", ...S30, payFreq: "semi" }),
  wk: mk("Wasim Weekly", { eid: "E03", ...S30, payFreq: "weekly", branchId: B.ggn._id, branch: B.ggn.name }),
  rev: mk("Ravi Revised", { eid: "E04", ...S30 }),
  out: mk("Uma Leaving", { eid: "E05", ...S30, doj: "2019-01-01", exited: true, lwd: `${M}-15` }),
};
await C("companies").insertOne({ _id: cid, name: "E2E Phase5 Co", orgV2: true, weeklyOff: [0], autoSync: false, salaryDay: 1, pfDay: 15, pfCeiling: true, adminPct: 1,
  mail: { invite: false, published: false, approvals: false } });
await C("branches").insertMany(Object.values(B));
await C("users").insertMany(Object.values(P));
// Ravi's last month is published at the old pay: a revision back-dated to it becomes arrears
const W = days(PM);
await C("payslips").insertOne({ cid, uid: P.rev._id, m: PM, wd: W, lop: 0, pd: W, basic: 20000, hra: 8000, ta: 1600, sp: 400, gross: 30000, pfE: 1800, pfR: 1800, net: 28200, pub: true });
// the old one-payslip-a-month unique index, as on a database from before pay periods
await C("payslips").createIndex({ uid: 1, m: 1 }, { unique: true });

// ---------------- helpers ----------------
const jar = new Map();
async function call(who, method, path, body, form) {
  const sid = jar.get(who);
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { ...(sid ? { cookie: `sid=${sid}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined) });
  const set = r.headers.getSetCookie?.().find((c) => c.startsWith("sid="));
  if (set) jar.set(who, set.slice(4).split(";")[0]);
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, ct, j: ct.includes("json") ? await r.json().catch(() => ({})) : {} };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const slipsOf = (p, m = M) => C("payslips").find({ uid: p._id, m }).sort({ ps: 1 }).toArray();
const sum = (xs, k) => xs.reduce((a, x) => a + (x[k] || 0), 0);
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n";
const upload = (who, fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append("file", new Blob([PDF], { type: "application/pdf" }), "doc.pdf");
  return call(who, "POST", "/api/documents", undefined, fd);
};

try {
  for (const w of ["hrA", "hrB", "ka"]) {
    const r = await call(w, "POST", "/api/auth/login", { email: P[w].email, password: PW });
    check(`${P[w].name} signs in`, r.status === 200, JSON.stringify(r.j));
  }

  console.log("\n[1] Settings and the employee's pay frequency");
  let r = await call("hrA", "PUT", "/api/settings", { lwfAuto: true, epfo: true });
  const co = await C("companies").findOne({ _id: cid });
  check("HR turns on automatic LWF and the EPFO admin / EDLI charges", r.status === 200 && co.lwfAuto === true && co.epfo === true, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hrA", "POST", "/api/employees", { name: "Bad Freq", email: "badfreq@e2e.test", eid: "E90", doj: "2026-01-01", payFreq: "daily" });
  check("an unknown pay frequency is refused", r.status === 400, `${r.status}`);
  r = await call("hrA", "POST", "/api/employees", { name: "Neha New", email: "neha@e2e.test", eid: "E91", doj: "2026-01-01", payFreq: "semi", basic: 0, hra: 0, ta: 0, sp: 0 });
  check("an employee is saved as paid twice a month", r.status === 200 && (await C("users").findOne({ email: "neha@e2e.test" }))?.payFreq === "semi", `${r.status} ${r.j.error ?? ""}`);

  console.log("\n[2] Salary revision back-dated into a published month: arrears");
  r = await call("hrA", "POST", `/api/employees/${P.rev._id}/revisions`, { eff: addM(M, 6), basic: 22000, hra: 8000, ta: 1600, sp: 400 });
  check("a revision more than 3 months ahead is refused", r.status === 400, `${r.status}`);
  r = await call("hrA", "POST", `/api/employees/${P.rev._id}/revisions`, { eff: PM, basic: 22000, hra: 8000, ta: 1600, sp: 400, why: "Annual increment" });
  check("revision from last month records Rs 2,000 arrears for the published month", r.status === 200 && r.j.arrears === 2000 && r.j.months === 1, `${r.status} ${JSON.stringify(r.j)}`);
  r = await call("hrA", "GET", `/api/employees/${P.rev._id}/revisions`);
  check("the revision is listed with its arrears", r.status === 200 && r.j.items?.[0]?.arrTotal === 2000 && r.j.now?.basic === 22000, JSON.stringify(r.j).slice(0, 200));

  console.log("\n[3] Full and final settlement: prepared by one person, approved by another");
  r = await call("hrA", "PUT", `/api/fnf/${P.out._id}`, { refresh: true, notice: { days: 10, by: "emp" } });
  check("HR Asha saves the settlement draft", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hrA", "GET", `/api/fnf/${P.out._id}`);
  const lines = r.j.fnf?.lines ?? [];
  const grat = lines.find((l) => l.k === "gratuity"), notice = lines.find((l) => l.k === "notice");
  // 2019-01-01 to the 15th of this month: 7+ years, the part year over 6 months counts as a year
  const yrs = Number(M.slice(0, 4)) - 2019 + (Number(M.slice(5, 7)) - 1 > 6 ? 1 : 0);
  check(`gratuity worked out at 15/26 x basic x ${yrs} years`, grat?.a === Math.round((20000 * 15 * yrs) / 26), JSON.stringify(grat));
  check("notice shortfall of 10 days is a deduction at gross / 30", notice?.t === "d" && notice?.a === 10000, JSON.stringify(notice));
  r = await call("hrA", "POST", `/api/fnf/${P.out._id}`, { ok: true });
  check("the person who prepared it cannot approve it", r.status === 403, `${r.status}`);
  r = await call("hrA", "PUT", `/api/fnf/${P.hrA._id}`, { refresh: true });
  check("nobody can prepare their own settlement, even HR", r.status === 403, `${r.status}`);
  r = await call("hrB", "POST", `/api/fnf/${P.out._id}`, { ok: true });
  check("a second HR person approves it", r.status === 200 && r.j.st === "approved", `${r.status} ${JSON.stringify(r.j)}`);
  r = await call("hrA", "PUT", `/api/fnf/${P.out._id}`, { refresh: true });
  check("an approved settlement cannot be edited", r.status === 409, `${r.status}`);
  r = await call("hrA", "GET", `/api/fnf/${P.out._id}/pdf`);
  check("the settlement statement PDF downloads", r.status === 200 && r.ct.includes("pdf"), `${r.status} ${r.ct}`);

  console.log("\n[4] Generating this month's payslips (old database index still in place)");
  r = await call("hrA", "POST", "/api/payroll", { m: M });
  check("weekly / twice-monthly payslips ask for the one-time database update", r.status === 409 && /migrate:periods/.test(r.j.error ?? ""), `${r.status} ${r.j.error ?? ""}`);
  execFileSync(process.execPath, ["scripts/migrate-periods.mjs", "--apply"], { env: { ...process.env, MONGODB_URI: URI }, stdio: "pipe" });
  const idx = (await C("payslips").indexes()).map((i) => i.name);
  check("the migration swaps the unique index to one payslip per pay period", idx.includes("uid_1_m_1_ps_1") && !idx.includes("uid_1_m_1"), idx.join(", "));
  r = await call("hrA", "POST", "/api/payroll", { m: M });
  check("generating again creates the rest", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hrA", "POST", "/api/payroll", { m: M });
  check("generating a third time creates nothing new", r.status === 200 && r.j.created === 0, JSON.stringify(r.j));

  console.log("\n[5] Monthly payslip: EPFO charges, LWF, revision arrears, F&F");
  const [ka] = await slipsOf(P.ka);
  const lwfMonth = Number(M.slice(5, 7)) === 12; // Karnataka LWF is due in December only
  check(`EPFO admin 0.5% and EDLI 0.5% of PF wages (Rs ${EPFO} each)`, ka?.adm === EPFO && ka?.edli === EPFO, `${ka?.adm} ${ka?.edli}`);
  check(lwfMonth ? "Karnataka LWF Rs 50 / Rs 100 in December" : "no Karnataka LWF outside December", lwfMonth ? ka?.lwfE === 50 && ka?.lwfR === 100 : !ka?.lwfE, `${ka?.lwfE} ${ka?.lwfR}`);
  const [rv] = await slipsOf(P.rev);
  check("the revised salary is paid this month with the arrears line", rv?.basic === 22000 && rv?.adj?.some((a) => a.src?.startsWith("rev:") && a.a === 2000), JSON.stringify(rv?.adj));
  check("the revision is marked as paid in this month", (await C("salaryrevs").findOne({ uid: P.rev._id }))?.paidIn === M);
  const [ot] = await slipsOf(P.out);
  check("the leaver's final payslip carries the settlement lines", !!ot?.fnf && ot?.adj?.some((a) => a.src?.startsWith("fnf:") && a.a === grat?.a), JSON.stringify(ot?.adj));

  console.log("\n[6] Pay periods");
  const se = await slipsOf(P.semi);
  check("twice a month: two payslips, 1st-15th and 16th-end", se.length === 2 && se[0].ps === `${M}-01` && se[0].pe === `${M}-15` && se[1].ps === `${M}-16` && se[1].pe === `${M}-${days(M)}`,
    se.map((s) => `${s.ps}..${s.pe}`).join(" "));
  check(`PF is capped on the month: Rs ${PF12} in all, no more than a monthly payslip`, sum(se, "pfE") === PF12 && (PFW === 20000 || se[1].pfE < se[0].pfE), se.map((s) => s.pfE).join("+"));
  check("the month's gross adds up to the monthly salary (to the rupee)", Math.abs(sum(se, "gross") - 30000) <= 1, `${sum(se, "gross")}`);
  check("monthly items (LWF) go on the last period only", !se[0].lwfE && (lwfMonth ? se[1].lwfE === 50 : !se[1].lwfE), se.map((s) => s.lwfE).join(","));
  check("each period has its own pay date (two days after it ends)", se[0].payDate > se[0].pe && se[0].payDate < se[1].payDate, se.map((s) => s.payDate).join(" "));
  const wk = await slipsOf(P.wk);
  check("weekly: one payslip a week, the month's days all covered once", wk.length >= 4 && sum(wk.map((s) => ({ d: Number(s.pe.slice(8)) - Number(s.ps.slice(8)) + 1 })), "d") === days(M),
    wk.map((s) => `${s.ps.slice(8)}-${s.pe.slice(8)}`).join(" "));
  check(`weekly: PF Rs ${PF12} for the month`, Math.abs(sum(wk, "pfE") - PF12) <= 1, wk.map((s) => s.pfE).join("+"));
  check("Haryana LWF (0.2%, max Rs 31, employer twice) on the month's gross, last week only", wk.at(-1).lwfE === 31 && wk.at(-1).lwfR === 62 && !sum(wk.slice(0, -1), "lwfE"),
    wk.map((s) => `${s.lwfE ?? 0}/${s.lwfR ?? 0}`).join(" "));
  r = await call("hrA", "POST", "/api/payroll/sync", { m: M });
  const se2 = await slipsOf(P.semi);
  check(`re-syncing keeps the month's PF at Rs ${PF12}`, r.status === 200 && sum(se2, "pfE") === PF12, `${r.status} ${se2.map((s) => s.pfE).join("+")}`);
  r = await call("hrA", "GET", `/api/payroll?m=${M}`);
  check("the payroll list shows every pay period", r.status === 200 && r.j.slips?.length === 1 + 2 + wk.length + 1 + 1, `${r.j.slips?.length}`);
  r = await call("hrA", "GET", `/api/slips/${se[0]._id}/pdf`);
  check("a pay period's payslip PDF downloads", r.status === 200 && r.ct.includes("pdf"), `${r.status} ${r.ct}`);

  console.log("\n[7] Reports: one row per person a month");
  r = await call("hrA", "GET", `/api/reports?type=pf&m=${M}`);
  const semiRow = r.j.rows?.find((x) => x[0] === P.semi.uan);
  check("PF report: one row per member (pay periods merged)", r.status === 200 && r.j.rows?.filter((x) => x[0] === P.semi.uan).length === 1 && r.j.rows?.filter((x) => x[0] === P.wk.uan).length === 1,
    `${r.status} ${r.j.rows?.length}`);
  check(`PF report: the merged row shows EPF wages Rs ${PFW} and Rs ${PF12}`, semiRow?.[3] === PFW && semiRow?.[6] === PF12, JSON.stringify(semiRow));
  r = await call("hrA", "GET", `/api/reports?type=register&m=${M}`);
  check("payroll register: one row per person", r.status === 200 && r.j.rows?.length === 5, `${r.j.rows?.length}`);
  for (const t of ["lwf", "bonus", "gratuity", "tds24q"]) {
    r = await call("hrA", "GET", `/api/reports?type=${t}&m=${M}`);
    check(`the ${t} report builds`, r.status === 200 && Array.isArray(r.j.rows), `${r.status} ${r.j.error ?? ""}`);
  }
  r = await call("hrA", "GET", `/api/reports?type=lwf&m=${M}`);
  check("LWF report lists the Haryana deduction", r.j.rows?.some((x) => x.includes(31)), JSON.stringify(r.j.rows?.slice(0, 3)));

  console.log("\n[8] TDS challans");
  r = await call("hrA", "POST", "/api/challans", { m: M, amt: 5000, bsr: "05100", no: "123", date: `${M}-07` });
  check("a BSR code that is not 7 digits is refused", r.status === 400, `${r.status}`);
  r = await call("hrA", "POST", "/api/challans", { m: M, amt: 5000, bsr: "0510032", no: "12345", date: `${M}-07` });
  check("a valid challan is saved", r.status === 200, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hrA", "GET", `/api/challans?m=${M}`);
  const ch = (r.j.items ?? r.j.challans ?? r.j ?? []);
  check("the challan is listed for the year", r.status === 200 && JSON.stringify(ch).includes("0510032"), JSON.stringify(r.j).slice(0, 200));
  r = await call("ka", "GET", `/api/challans?m=${M}`);
  check("an employee cannot see the challans", r.status === 403 || r.status === 404, `${r.status}`);

  console.log("\n[9] Pre-payroll check");
  r = await call("hrA", "GET", `/api/payroll/check?m=${M}`);
  check("the check runs and returns blockers / warnings", r.status === 200 && Array.isArray(r.j.blockers) && Array.isArray(r.j.warnings), `${r.status} ${JSON.stringify(r.j).slice(0, 200)}`);
  // days are entered by hand in this company (attendance sync off), so the leaver is flagged for HR to set them
  check("the check flags the leaver's final month", JSON.stringify(r.j.warnings).includes(P.out.name), JSON.stringify(r.j.warnings).slice(0, 300));
  r = await call("ka", "GET", `/api/payroll/check?m=${M}`);
  check("an employee cannot run it", r.status === 403 || r.status === 404 || r.status === 401, `${r.status}`);

  console.log("\n[10] Employee documents");
  r = await upload("hrA", { uid: String(P.ka._id), cat: "offer" });
  const offer = r.j.id;
  check("HR uploads an offer letter: verified at once", r.status === 200 && r.j.st === "verified", `${r.status} ${JSON.stringify(r.j)}`);
  r = await upload("ka", { cat: "pan" });
  const pan = r.j.id;
  check("the employee uploads their PAN card: waits for HR", r.status === 200 && r.j.st === "submitted", `${r.status} ${JSON.stringify(r.j)}`);
  r = await upload("ka", { cat: "offer" });
  check("the employee cannot upload an HR-only document", r.status === 403 || r.status === 400, `${r.status}`);
  r = await call("ka", "PUT", `/api/documents/${pan}`, { ok: true });
  check("the employee cannot verify their own document", r.status === 403 || r.status === 404, `${r.status}`);
  r = await call("hrA", "PUT", `/api/documents/${pan}`, { ok: false });
  check("rejecting needs a reason", r.status === 400, `${r.status}`);
  r = await call("hrA", "PUT", `/api/documents/${pan}`, { ok: true });
  check("HR verifies it", r.status === 200 && (await C("empdocs").findOne({ _id: new ObjectId(pan) }))?.st === "verified", `${r.status} ${r.j.error ?? ""}`);
  r = await call("ka", "GET", `/api/documents?uid=${P.semi._id}`);
  check("an employee cannot list someone else's documents", r.status === 403 || r.status === 404, `${r.status}`);
  r = await call("ka", "GET", "/api/documents");
  check("the employee sees their own checklist", r.status === 200 && JSON.stringify(r.j).includes("pan"), `${r.status}`);
  r = await call("hrA", "GET", `/api/documents/${pan}/file`);
  check("HR opens the file", r.status === 200, `${r.status}`);
  r = await call("hrA", "DELETE", `/api/documents/${offer}`, { why: "" });
  check("removing needs a reason", r.status === 400, `${r.status}`);
  r = await call("hrA", "DELETE", `/api/documents/${offer}`, { why: "Uploaded the wrong file" });
  check("HR removes a document with a reason (kept, marked deleted)", r.status === 200 && (await C("empdocs").findOne({ _id: new ObjectId(offer) }))?.del === true, `${r.status} ${r.j.error ?? ""}`);
  r = await call("hrA", "GET", "/api/documents/overview");
  check("the company overview loads", r.status === 200 && Array.isArray(r.j.rows), `${r.status}`);
} catch (e) {
  fail++;
  console.error("  ERROR", e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
}
