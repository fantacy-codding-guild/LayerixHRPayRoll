// End-to-end check of the Phase 3 acceptance criteria (itemised expenses, receipts, per-line approval, team spend).
//
//   1. start the app on the test database, mail off:  MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= npx next dev -p 3100
//   2. run:                                           npm run e2e:expenses        (add -- --keep to leave the test data)
//
// Safety: refuses to run unless the database name ends in "_e2e"; drops it at the end.
import mongoose from "mongoose";
import { SignJWT } from "jose";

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
const ist = () => new Date(Date.now() + 5.5 * 3600e3);
const day = (back) => new Date(ist().getTime() - back * 86400e3).toISOString().slice(0, 10);
// the two most recent past days that are not Sundays (the seeded weekly off): d1 for expenses, d2 for a day of leave
const past = [1, 2, 3, 4].map(day).filter((d) => new Date(d + "T00:00:00Z").getUTCDay() !== 0);
const [d1, d2] = past, month = d1.slice(0, 7);

// ---------------- seed ----------------
// Pune (main branch: its head oversees the company) > Sales (head dm) > Alpha (lead tl) > staff;  Bengaluru (head bm2) > Ops (head dm2) > staff2
const cid = new ObjectId(), pune = new ObjectId(), blr = new ObjectId(), sales = new ObjectId(), ops = new ObjectId(), alpha = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.slice(0, 6).toUpperCase(), basic: 40000, branch: "Pune", dept: "Sales", branchId: pune, deptId: sales, ...o });
const P = {
  hr: mk("HR Admin", { role: "hr", branchId: undefined, deptId: undefined }),
  bm: mk("Pune Boss"), dm: mk("Sales Head"), tl: mk("Team Lead", { teamId: alpha }), staff: mk("Staff Pune", { teamId: alpha }),
  bm2: mk("Blr Boss", { branch: "Bengaluru", dept: "Ops", branchId: blr, deptId: ops }),
  dm2: mk("Ops Head", { branch: "Bengaluru", dept: "Ops", branchId: blr, deptId: ops }),
  staff2: mk("Staff Blr", { branch: "Bengaluru", dept: "Ops", branchId: blr, deptId: ops }),
};
await C("companies").insertOne({ _id: cid, name: "E2E Expenses Co", orgV2: true, weeklyOff: [0], mail: { invite: false, published: false, approvals: false }, policy: { claimDays: 30, billAbove: 500 }, travel: { bikeRate: 5, daFood: 300, daNoFood: 600 } });
await C("users").insertMany(Object.values(P));
await C("branches").insertMany([{ _id: pune, cid, name: "Pune", isMain: true, head: P.bm._id, active: true }, { _id: blr, cid, name: "Bengaluru", isMain: false, head: P.bm2._id, active: true }]);
await C("departments").insertMany([{ _id: sales, cid, name: "Sales", branchId: pune, head: P.dm._id, active: true }, { _id: ops, cid, name: "Ops", branchId: blr, head: P.dm2._id, active: true }]);
await C("teams").insertOne({ _id: alpha, cid, name: "Alpha", deptId: sales, lead: P.tl._id, active: true });

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u) => new SignJWT({ tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body) {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE + path, { method, headers: { cookie: `sid=${await token(u)}`, ...(body && !isForm ? { "content-type": "application/json" } : {}) }, body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json().catch(() => ({})) : {}, ct, csp: r.headers.get("content-security-policy") };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const upload = (u, lineId, bytes, name = "bill.png", type = "image/png") => { const f = new FormData(); f.append("lineId", lineId); f.append("file", new Blob([bytes], { type }), name); return call(u, "POST", "/api/expenses/receipts", f); };

try {
  // re-save each unit through the app so it writes the unit heads' manager grants, as it does in real use
  for (const [kind, id, b] of [["branches", pune, { name: "Pune", state: "Maharashtra", isMain: true, head: String(P.bm._id) }], ["branches", blr, { name: "Bengaluru", state: "Karnataka", head: String(P.bm2._id) }],
    ["departments", sales, { name: "Sales", branchId: String(pune), head: String(P.dm._id) }], ["departments", ops, { name: "Ops", branchId: String(blr), head: String(P.dm2._id) }],
    ["teams", alpha, { name: "Alpha", deptId: String(sales), lead: String(P.tl._id), members: [String(P.tl._id), String(P.staff._id)] }]]) {
    const x = await call(P.hr, "PUT", `/api/org/${kind}/${id}`, b);
    if (x.status !== 200) throw new Error(`seeding ${kind} failed: ${x.status} ${JSON.stringify(x.j)}`);
  }
  console.log(`\n(test dates: ${d1}, ${d2})`);
  console.log("\n[1] Categories and computed amounts");
  let r = await call(P.staff, "GET", "/api/expenses");
  const cat = (k) => r.j.categories.find((c) => c.key === k)._id;
  check("six default categories are seeded, rates from company travel settings", r.status === 200 && r.j.categories.length === 6, `${r.status} ${r.j.categories?.length}`);
  const cats = { bike: cat("bike"), da: cat("da"), material: cat("material"), food: cat("food"), other: cat("other"), ticket: cat("ticket") };
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.bike, date: d1, km: 42, amount: 99999, from: "Office", to: "Client site" });
  const bike = r.j.id;
  check("bike line: 42 km x Rs 5 = Rs 210, the sent amount 99,999 is ignored", r.status === 200 && r.j.amount === 210, JSON.stringify(r.j));
  r = await call(P.staff, "PUT", `/api/expenses/lines/${bike}`, { catId: cats.bike, date: d1, km: 42, amount: 5000, from: "Office", to: "Client site" });
  check("editing a bike line can't change the computed amount", r.j.amount === 210, JSON.stringify(r.j));
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.bike, date: d1, km: 10 });
  check("bike line without from / to is refused", r.status === 400, `${r.status} ${r.j.error}`);
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.da, date: d1, foodProvided: false, amount: 9999 });
  check("daily allowance, food not provided = Rs 600", r.j.amount === 600, JSON.stringify(r.j));
  const da = r.j.id;
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.da, date: d1, foodProvided: true });
  check("a second daily allowance for the same day is refused", r.status === 409, `${r.status} ${r.j.error}`);
  r = await call(P.staff, "POST", "/api/requests", { ty: "leave", c: "CL", from: d2, to: d2, why: "e2e" });
  const leave = r.j.id;
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.da, date: d2, foodProvided: true });
  check("no daily allowance on a day of leave", r.status === 400 && /leave/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.food, date: day(-1), amount: 100 });
  check("a future date is refused", r.status === 400, `${r.status}`);

  console.log("\n[2] Receipts");
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.material, date: d1, amount: 450, item: "RJ45 crimping tool", vendor: "Local store", reason: "Needed to terminate cables at the client site" });
  const mat = r.j.id;
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.other, date: d1, amount: 1000, reason: "Parking and tolls for the site visit" });
  const other = r.j.id;
  r = await call(P.staff, "POST", "/api/expenses/submit", { ids: [bike, da, mat, other] });
  check("material line without its bill can't be submitted", r.status === 400 && /bill/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await upload(P.staff, mat, new TextEncoder().encode("MZ fake exe"), "bill.png");
  check("a non-image / non-PDF file is refused, whatever its name", r.status === 415, `${r.status} ${r.j.error}`);
  r = await upload(P.staff, mat, new Uint8Array(5 * 1024 * 1024 + 10).fill(0xff), "big.jpg", "image/jpeg");
  check("a file over 5 MB is refused", r.status === 413, `${r.status} ${r.j.error}`);
  r = await upload(P.staff, mat, PNG);
  const receipt = r.j.id;
  check("a PNG bill is accepted", r.status === 200 && !!receipt, JSON.stringify(r.j));
  r = await upload(P.staff2, mat, PNG);
  check("someone else can't attach to your line", r.status === 404, `${r.status}`);

  console.log("\n[3] Flags shown to the approver");
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.food, date: d1, amount: 300, billNo: "HOTEL-77" });
  const food = r.j.id;
  await call(P.staff2, "POST", "/api/expenses/lines", { catId: cats.food, date: d1, amount: 300, billNo: "HOTEL-77" });
  r = await call(P.staff2, "GET", "/api/expenses");
  const f2 = r.j.drafts.find((x) => x.billNo === "HOTEL-77");
  check("a bill number reused by ANOTHER employee is flagged as a duplicate", f2?.flags.includes("duplicate"), JSON.stringify(f2?.flags));
  check("food over Rs 200 without a receipt is flagged", f2?.flags.includes("missing_receipt"), JSON.stringify(f2?.flags));
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.food, date: d1, amount: 350 });
  const food2 = r.j.id;
  r = await call(P.staff, "GET", "/api/expenses");
  check("two food lines on one day (Rs 650 > Rs 500 limit) are flagged over the daily limit", r.j.drafts.find((x) => x._id === food2)?.flags.includes("over_daily"), JSON.stringify(r.j.drafts.find((x) => x._id === food2)?.flags));
  await call(P.staff, "DELETE", `/api/expenses/lines/${food2}`);

  console.log("\n[4] Submit, per-line approval, payout amount");
  r = await call(P.staff, "POST", "/api/expenses/submit", { ids: [bike, da, mat, other, food], title: "Site visit" });
  const claim = r.j.id;
  let q = await C("reqs").findOne({ _id: new ObjectId(claim) });
  check("claim submitted: Rs 2,560 over 5 lines, Team Lead then HR", r.status === 200 && q.d.amt === 2560 && q.steps.map((s) => s.un ?? s.role).join() === "Team Lead,hr_admin", `${r.status} ${q?.d.amt} ${q?.steps.map((s) => s.un ?? s.role)}`);
  check("the duplicate-bill flag travels with the claim", q.d.lines.find((l) => l.billNo === "HOTEL-77").flags.includes("duplicate"), JSON.stringify(q.d.lines.find((l) => l.billNo === "HOTEL-77").flags));
  r = await call(P.staff, "PUT", `/api/expenses/lines/${bike}`, { catId: cats.bike, date: d1, km: 100, from: "a", to: "b" });
  check("a submitted line can't be edited", r.status === 400, `${r.status}`);
  const otherLine = q.d.lines.find((l) => l.amount === 1000).id;
  r = await call(P.tl, "POST", `/api/expenses/${claim}/review`, { decision: "approved", lines: [{ id: otherLine, action: "reduce", amount: 800 }] });
  check("reducing a line without a reason is refused", r.status === 400 && /reason/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.tl, "POST", `/api/expenses/${claim}/review`, { decision: "approved", lines: [{ id: otherLine, action: "reduce", amount: 1200, note: "more" }] });
  check("raising a line above the claimed amount is refused", r.status === 400, `${r.status} ${r.j.error}`);
  r = await call(P.hr, "POST", `/api/expenses/${claim}/review`, { decision: "approved" });
  check("HR can't act before the team lead's step", r.status === 403, `${r.status}`);
  r = await call(P.tl, "POST", `/api/expenses/${claim}/review`, { decision: "approved", lines: [{ id: otherLine, action: "reduce", amount: 800, note: "Only Rs 800 is supported by the toll slips" }] });
  check("TL approves Rs 800 of the Rs 1,000 line (acceptance)", r.status === 200 && r.j.apAmt === 2360 && r.j.st === "pending", JSON.stringify(r.j));
  r = await call(P.hr, "POST", `/api/expenses/${claim}/review`, { decision: "approved", lines: [{ id: otherLine, action: "reduce", amount: 900, note: "restore" }] });
  check("the next approver can't raise it back", r.status === 400, `${r.status} ${r.j.error}`);
  r = await call(P.hr, "POST", `/api/expenses/${claim}/review`, { decision: "approved" });
  q = await C("reqs").findOne({ _id: new ObjectId(claim) });
  check("HR approves; the claim is approved at Rs 2,360", r.status === 200 && q.st === "approved" && q.d.apAmt === 2360 && q.d.lines.find((l) => l.id === otherLine).apSt === "reduced", JSON.stringify({ st: q.st, ap: q.d.apAmt }));
  check("the reduction is recorded with who, from, to and why", q.d.rev?.[0]?.bn === "Team Lead" && q.d.rev[0].changes[0].from === 1000 && q.d.rev[0].changes[0].to === 800, JSON.stringify(q.d.rev));
  const ledger = await C("payables").findOne({ sourceId: new ObjectId(claim) });
  check("final approval puts the claim in the payables ledger at once", ledger?.status === "approved" && ledger?.source === "expense", JSON.stringify(ledger));
  r = await call(P.hr, "GET", "/api/payables");
  const pay = r.j.items?.find((x) => x.id === String(ledger?._id));
  check("Finance's payment list pays the approved Rs 2,360, not the claimed Rs 2,560", pay?.amount === 2360, JSON.stringify(pay));

  console.log("\n[5] Receipt access");
  const get = async (u) => (await call(u, "GET", `/api/expenses/receipts/${receipt}`));
  r = await get(P.staff);
  check("the owner can open their receipt, served sandboxed", r.status === 200 && r.ct.startsWith("image/png") && /sandbox/.test(r.csp ?? ""), `${r.status} ${r.ct} ${r.csp}`);
  check("the approver (team lead) can open it", (await get(P.tl)).status === 200);
  check("the Pune branch manager can open it (covers the employee)", (await get(P.bm)).status === 200);
  check("another employee gets 404", (await get(P.staff2)).status === 404);
  check("the Bengaluru branch manager gets 404", (await get(P.bm2)).status === 404);
  r = await call(P.staff, "DELETE", `/api/expenses/receipts/${receipt}`);
  check("a receipt on a submitted claim can't be deleted (retention)", r.status === 404, `${r.status}`);

  console.log("\n[6] Team spend (R5): scope enforced on the server");
  const s2 = await call(P.staff2, "GET", "/api/expenses");
  await call(P.staff2, "POST", "/api/expenses/submit", { ids: s2.j.drafts.map((x) => x._id) });
  const spend = async (u) => { const x = await call(u, "GET", `/api/expenses/spend?from=${month}&to=${month}`); return { status: x.status, who: [...new Set((x.j.rows ?? []).map((y) => y.name))].sort(), rows: x.j.rows }; };
  let s = await spend(P.bm);
  check("the main-branch (Pune) manager oversees the whole company", JSON.stringify(s.who) === JSON.stringify(["Staff Blr", "Staff Pune"]), `${s.status} ${JSON.stringify(s.who)}`);
  s = await spend(P.bm2);
  check("Bengaluru branch manager sees Bengaluru only", JSON.stringify(s.who) === JSON.stringify(["Staff Blr"]), `${s.status} ${JSON.stringify(s.who)}`);
  s = await spend(P.dm);
  check("Sales department manager sees their department only", JSON.stringify(s.who) === JSON.stringify(["Staff Pune"]), JSON.stringify(s.who));
  s = await spend(P.dm2);
  check("Ops department manager (Bengaluru) sees only Ops", JSON.stringify(s.who) === JSON.stringify(["Staff Blr"]), JSON.stringify(s.who));
  s = await spend(P.hr);
  check("HR sees everyone", JSON.stringify(s.who) === JSON.stringify(["Staff Blr", "Staff Pune"]), JSON.stringify(s.who));
  const tot = (await spend(P.hr)).rows.filter((x) => x.name === "Staff Pune").reduce((a, x) => a + x.approved, 0);
  check("spend shows approved amounts after reductions (Rs 2,360)", tot === 2360, String(tot));
  s = await spend(P.staff);
  check("an ordinary employee can't open team spend", s.status === 403, `${s.status}`);
  r = await call(P.bm2, "GET", `/api/expenses/spend/${P.staff._id}?from=${month}&to=${month}`);
  check("drill-down into another branch's employee is 404", r.status === 404, `${r.status}`);
  r = await call(P.bm, "GET", `/api/expenses/spend/${P.staff._id}?from=${month}&to=${month}`);
  check("drill-down lists the employee's lines with outcomes", r.status === 200 && r.j.lines.length === 5 && r.j.lines.some((l) => l.apSt === "reduced"), `${r.status} ${r.j.lines?.length}`);

  console.log("\n[7] Withdraw, rate changes, category admin");
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.ticket, date: d1, amount: 150, from: "Pune", to: "Lonavala", mode: "Train" });
  const tk = r.j.id;
  r = await call(P.staff, "POST", "/api/expenses/submit", { ids: [tk] });
  const c2 = r.j.id;
  r = await call(P.staff, "POST", `/api/requests/${c2}/cancel`);
  const back = await C("expenselines").findOne({ _id: new ObjectId(tk) });
  check("withdrawing a claim puts its lines back in the draft", r.status === 200 && back.st === "draft" && !back.reqId, `${r.status} ${back?.st}`);
  r = await call(P.staff, "PUT", `/api/expenses/categories/${cats.bike}`, { name: "x", kind: "per_km", taxTreatment: "reimbursement" });
  check("an employee can't change categories", r.status === 403, `${r.status}`);
  r = await call(P.hr, "PUT", `/api/expenses/categories/${cats.bike}`, { name: "Travel - own two-wheeler", kind: "per_km", rate: 6, needsRoute: true, taxTreatment: "reimbursement" });
  r = await call(P.staff, "POST", "/api/expenses/lines", { catId: cats.bike, date: d1, km: 10, from: "a", to: "b" });
  const oldBike = (await C("reqs").findOne({ _id: new ObjectId(claim) })).d.lines.find((l) => l.kind === "per_km");
  check("a new rate applies to new lines (10 km = Rs 60); saved lines keep Rs 5", r.j.amount === 60 && oldBike.rate === 5 && oldBike.amount === 210, `${r.j.amount} ${oldBike.rate}`);
  r = await call(P.hr, "PUT", `/api/expenses/categories/${cats.bike}`, { name: "Bike", kind: "actual", taxTreatment: "reimbursement" });
  check("a built-in category's calculation type can't be changed", r.status === 400, `${r.status}`);
  await call(P.staff, "POST", `/api/requests/${leave}/cancel`);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
