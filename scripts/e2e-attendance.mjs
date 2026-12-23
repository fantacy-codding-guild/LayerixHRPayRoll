// End-to-end check of attendance by the reporting person: the account switch, the day sheet, filling recent missed days,
// attendance requests (the employee asks, the reporting person approves) and the team leave page.
//
//   1. start the app on the test database, mail off:  MONGODB_URI=<.../payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
//   2. run:                                           npm run e2e:attendance          (add -- --keep to leave the test data)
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
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), month = today.slice(0, 7);
const plus = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
const sunday = (d) => new Date(d + "T00:00:00Z").getUTCDay() === 0;
// last month: over, never within the 7 days a manager may mark for its first two weeks, and always within 90 days
const pm = plus(`${month}-01`, -1).slice(0, 7);
const W = Array.from({ length: 31 }, (_, i) => `${pm}-${String(i + 1).padStart(2, "0")}`).filter((d) => plus(d, 0) === d && !sunday(d)).slice(0, 14);
const recent = [3, 4, 5, 6].map((n) => plus(today, -n)).find((d) => !sunday(d)); // a working day a manager may still mark

// ---------------- seed: Pune (main, head bm) > Sales (head dm) > Alpha (lead tl) > staff; Delhi (head om) ----------------
const cid = new ObjectId(), pune = new ObjectId(), delhi = new ObjectId(), sales = new ObjectId(), alpha = new ObjectId();
const mk = (name, o = {}) => ({ _id: new ObjectId(), cid, email: `${name.toLowerCase().replace(/\W/g, "")}@att-e2e.test`, name, role: "emp", active: true, exited: false, tv: 0, eid: name.replace(/\W/g, "").toUpperCase(), basic: 20000, branch: "Pune", dept: "Sales", branchId: pune, deptId: sales, doj: "2024-01-01", ...o });
const P = {
  hr: mk("HR Login", { role: "hr", eid: undefined, branchId: undefined, deptId: undefined }),
  bm: mk("Branch Boss"), dm: mk("Dept Head"), tl: mk("Team Lead", { teamId: alpha }),
  asha: mk("Asha", { teamId: alpha }), ravi: mk("Ravi", { teamId: alpha }), away: mk("Away Today", { teamId: alpha }),
  om: mk("Other Boss", { branch: "Delhi", dept: undefined, branchId: delhi, deptId: undefined }),
};
await C("companies").insertOne({ _id: cid, name: "E2E Attendance Co", orgV2: true, branches: ["Pune", "Delhi"], departments: ["Sales"], weeklyOff: [0], mail: { invite: false, published: false, approvals: false, escalateDays: 3 }, policy: { attDays: 2, mgrDays: 7, claimDays: 30 }, holidays: [{ d: W[9], n: "Test holiday" }], lockedMonths: [], createdAt: new Date() });
await C("users").insertMany(Object.values(P));
await C("branches").insertMany([{ _id: pune, cid, name: "Pune", isMain: true, head: P.bm._id, active: true }, { _id: delhi, cid, name: "Delhi", isMain: false, head: P.om._id, active: true }]);
await C("departments").insertOne({ _id: sales, cid, name: "Sales", branchId: pune, head: P.dm._id, active: true });
await C("teams").insertOne({ _id: alpha, cid, name: "Alpha", deptId: sales, lead: P.tl._id, active: true });
await C("reqs").insertOne({ cid, uid: P.away._id, ty: "leave", st: "approved", d: { c: "CL", from: today, to: today, half: "", days: 1, why: "Family" }, steps: [{ r: "line_manager", uid: P.tl._id, st: "approved", bn: "Team Lead" }], createdAt: new Date() });

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
let n = 0;
const token = (u) => new SignJWT({ tv: 0, n: n++ }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime("1h").sign(secret);
async function call(u, method, path, body) {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { cookie: `sid=${await token(u)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = {}; try { j = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, j, text };
}
let pass = 0, fail = 0;
function check(label, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`); }
}
const id = (u) => String(u._id), eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const att = (u, d) => C("atts").findOne({ uid: u._id, d });
const sheet = async (u, d) => (await call(u, "GET", `/api/attendance/day${d ? `?d=${d}` : ""}`)).j;
const mark = (u, d, marks, why) => call(u, "POST", "/api/attendance/day", { d, marks: marks.map(([p, s]) => ({ uid: typeof p === "string" ? p : id(p), s })), ...(why ? { why } : {}) });
const monthOfP = async (u, who, m = pm) => (await call(u, "GET", `/api/attendance?m=${m}${who ? `&uid=${id(who)}` : ""}`)).j;
const askFor = (u, days, o = {}) => call(u, "POST", "/api/requests", { ty: "att", m: pm, days, s: "P", why: "No network at the site", ...o });
const decide = async (u, rid, decision = "approved", note = "") => { const r = await call(u, "POST", "/api/approvals", { ids: [rid], decision, note }); return r.j.results?.[0] ?? { ok: false, error: `status ${r.status}` }; };
const inbox = async (u) => (await call(u, "GET", "/api/approvals?ty=att")).j.items ?? [];

try {
  // name the heads the way HR does: that is what gives each of them the matching role
  const named = [];
  for (const [kind, unit, b] of [
    ["branches", pune, { name: "Pune", state: "Maharashtra", isMain: true, head: id(P.bm), active: true }],
    ["branches", delhi, { name: "Delhi", state: "Karnataka", isMain: false, head: id(P.om), active: true }],
    ["departments", sales, { name: "Sales", branchId: String(pune), head: id(P.dm), active: true }],
    ["teams", alpha, { name: "Alpha", deptId: String(sales), lead: id(P.tl), active: true }],
  ]) named.push(await call(P.hr, "PUT", `/api/org/${kind}/${unit}`, b));
  check("HR names the heads of the branches, the department and the team", named.every((x) => x.status === 200) && (await C("userroles").countDocuments({ cid, src: "head" })) === 4, named.map((x) => `${x.status} ${x.j.error ?? ""}`).join(" | "));

  console.log("\n[1] The account switch: only for people who manage someone");
  let r = await call(P.asha, "GET", "/me");
  check("an employee sees no manager account", r.status === 200 && !r.text.includes("Manager account") && !r.text.includes("You are in"), `status ${r.status}`);
  r = await call(P.tl, "GET", "/me");
  check("a team lead starts in My account, with a switch to the manager account", r.text.includes("Manager account") && r.text.includes("/me/manage") && r.text.includes("You are in"), `status ${r.status}`);
  r = await call(P.tl, "GET", "/me/team");
  check("the manager account opens", r.status === 200 && r.text.includes("Team attendance") && r.text.includes("Team leave"), `status ${r.status}`);
  const shut = await Promise.all([call(P.asha, "GET", "/api/attendance/day"), call(P.asha, "GET", "/api/team/leave"), mark(P.asha, today, [[P.ravi, "P"]])]);
  check("an employee can't read or mark a team through the API", shut.every((x) => x.status === 403), shut.map((x) => x.status).join());

  console.log("\n[2] The day sheet");
  let s = await sheet(P.tl);
  check("a team lead sees their team, not themselves or anyone else", eq(s.rows?.map((x) => x.name), ["Asha", "Away Today", "Ravi"]) && s.d === today, JSON.stringify(s.rows?.map((x) => x.name)));
  check("someone on approved leave can't be marked", s.rows.find((x) => x.name === "Away Today")?.can === false && s.rows.find((x) => x.name === "Asha")?.can === true);
  check("no salary is sent", !/basic|gross|salary|"acc"|pan/i.test(JSON.stringify(s)));
  r = await mark(P.tl, today, [[P.asha, "P"], [P.ravi, "A"], [P.away, "P"]]);
  let a = await att(P.asha, today);
  check("present and absent are saved for today; the person on leave is skipped", r.j.marked === 2 && r.j.skipped === 1 && a.s === "P" && a.bn === "Team Lead" && String(a.cid) === String(cid) && (await att(P.ravi, today)).s === "A" && !(await att(P.away, today)), JSON.stringify(r.j));
  r = await call(P.asha, "POST", "/api/attendance", { d: today, s: "WFH" });
  check("the employee can't change a day their manager marked", r.status === 403, `${r.status} ${r.j.error}`);
  r = await mark(P.tl, today, [[P.ravi, "P"]]);
  check("the manager corrects their own mark", r.j.marked === 1 && (await att(P.ravi, today)).s === "P", JSON.stringify(r.j));
  r = await mark(P.dm, today, [[P.ravi, "A"]]);
  check("another manager can't change it", r.j.marked === 0 && (await att(P.ravi, today)).s === "P", JSON.stringify(r.j));
  r = await mark(P.tl, today, [[P.ravi, ""]]);
  check("pressing it again takes the mark back", r.j.marked === 1 && !(await att(P.ravi, today)), JSON.stringify(r.j));
  await call(P.ravi, "POST", "/api/attendance", { d: today, s: "WFH" });
  r = await mark(P.tl, today, [[P.ravi, "A"]]);
  check("what the employee marked is never changed by the manager", r.j.marked === 0 && (await att(P.ravi, today)).s === "WFH", JSON.stringify(r.j));
  const no = await Promise.all([mark(P.tl, today, [[P.tl, "P"]]), mark(P.om, today, [[P.asha, "A"]]), mark(P.tl, today, [[P.dm, "P"]])]);
  check("not yourself, not another branch, not your own manager", no.every((x) => x.status === 403), no.map((x) => x.status).join());
  const bad = await Promise.all([mark(P.tl, plus(today, 1), [[P.asha, "P"]]), mark(P.tl, W[0], [[P.asha, "P"]]), mark(P.tl, today, [[P.asha, "X"]]), mark(P.tl, today, [[id(P.tl).toUpperCase(), "P"]]), mark(P.tl, "2026-02-30", [[P.asha, "P"]])]);
  check("no future day, no day past the limit, no unknown status, id or date", bad.every((x) => x.status === 400) && !(await att(P.asha, W[0])), bad.map((x) => `${x.status} ${x.j.error}`).join(" | "));
  r = await mark(P.hr, W[13], [[P.asha, "HD"]], "Left early, confirmed");
  check("HR marks any earlier day", r.j.marked === 1 && (await att(P.asha, W[13]))?.why === "Left early, confirmed", JSON.stringify(r.j));
  check("every mark and correction is in the audit log", (await C("audits").countDocuments({ cid, e: "attendance", by: P.tl._id })) === 4, String(await C("audits").countDocuments({ cid, e: "attendance", by: P.tl._id })));

  console.log("\n[3] One person's days, by their manager");
  r = await call(P.tl, "POST", "/api/attendance/fill", { uid: id(P.asha), m: recent.slice(0, 7), days: [recent], s: "P", why: "Was at the site" });
  check("a recent missed day can be filled", r.j.marked === 1, `${r.status} ${JSON.stringify(r.j)}`);
  r = await call(P.tl, "POST", "/api/attendance/fill", { uid: id(P.asha), m: pm, days: [W[0]], s: "P", why: "Was at the site" });
  check("an older one is refused, with the way to do it", r.status === 403 && /attendance request/.test(r.j.error), `${r.status} ${r.j.error}`);
  r = await call(P.om, "POST", "/api/attendance/fill", { uid: id(P.asha), m: recent.slice(0, 7), days: [recent], s: "P", why: "Was at the site" });
  check("another branch's manager can't", r.status === 403, `${r.status} ${r.j.error}`);
  const one = (u, st) => call(u, "POST", "/api/attendance", { uid: id(P.dm), d: today, s: st, why: "In the office" });
  const two = [await one(P.bm, "A"), await one(P.bm, "P"), await one(P.tl, "A")];
  check("marking one person today and changing your own mark work; someone junior can't", eq(two.map((x) => x.status), [200, 200, 403]) && (await att(P.dm, today)).s === "P", two.map((x) => `${x.status} ${x.j.error ?? ""}`).join(" | "));

  console.log("\n[4] The employee asks for missed days");
  let mine = await monthOfP(P.asha);
  check("their page offers the days they can no longer mark", mine.askable.includes(W[0]) && !mine.askable.includes(W[9]) && !mine.askable.includes(W[13]) && mine.rights === null && mine.fillable.length === 0, JSON.stringify(mine.askable));
  const lop0 = (await call(P.hr, "GET", `/api/attendance/summary?m=${pm}`)).j.rows.find((x) => x.id === id(P.asha)).lop;
  r = await askFor(P.asha, W.slice(0, 5), { tin: "09:30", tout: "18:30", uid: id(P.ravi) });
  const r1 = r.j.id;
  check("the request goes to their team lead", r.status === 200 && r.j.to === "Team Lead", `${r.status} ${JSON.stringify(r.j)}`);
  mine = await monthOfP(P.asha);
  check("the days show as asked and nothing is marked yet", eq(mine.asked, W.slice(0, 5)) && !mine.askable.includes(W[0]) && !(await att(P.asha, W[0])) && !(await C("reqs").findOne({ uid: P.ravi._id, ty: "att" })), JSON.stringify(mine.asked));
  const sun = Array.from({ length: 14 }, (_, i) => `${pm}-${String(i + 1).padStart(2, "0")}`).find(sunday);
  const wrong = [await askFor(P.asha, [W[0]]), await askFor(P.asha, [W[13]]), await askFor(P.asha, [sun]), await askFor(P.asha, [W[9]]), await askFor(P.asha, [today], { m: month }), await askFor(P.asha, [W[6]], { s: "A" }), await askFor(P.asha, [W[6]], { why: "" }), await askFor(P.asha, []), await askFor(P.asha, [{ $gt: "" }]), await askFor(P.asha, [plus(today, -120)], { m: plus(today, -120).slice(0, 7) })];
  check("refused: asked twice, already marked, a Sunday, a holiday, today, absent, no reason, no days, junk, too old", eq(wrong.map((x) => x.status), [409, 400, 400, 400, 400, 400, 400, 400, 400, 400]), wrong.map((x) => `${x.status} ${x.j.error}`).join(" | "));
  const box = await inbox(P.tl);
  check("it is in the team lead's approvals", box.length === 1 && box[0]._id === r1 && box[0].canAct === true && (await call(P.tl, "GET", "/api/approvals/count")).j.n >= 1, JSON.stringify(box.map((x) => [x._id, x.canAct])));
  const nope = [await decide(P.asha, r1), await decide(P.ravi, r1), await decide(P.om, r1)];
  check("they can't approve it themselves, nor can a colleague or another branch's manager", nope.every((x) => !x.ok) && !(await att(P.asha, W[0])), JSON.stringify(nope));
  await call(P.hr, "POST", "/api/attendance", { uid: id(P.asha), d: W[1], s: "HD", why: "Known half day" }); // HR marks one of them meanwhile
  let d1 = await decide(P.tl, r1);
  a = await att(P.asha, W[0]);
  check("approval marks the days, with the times and who approved", d1.ok && a?.s === "P" && a.tin === "09:30" && a.tout === "18:30" && a.bn === "Team Lead" && /Asked by the employee/.test(a.why) && String(a.cid) === String(cid), JSON.stringify({ d1, a }));
  check("a day marked in the meantime keeps that mark", (await att(P.asha, W[1])).s === "HD");
  const lop1 = (await call(P.hr, "GET", `/api/attendance/summary?m=${pm}`)).j.rows.find((x) => x.id === id(P.asha)).lop;
  check("four and a half days no longer count as loss of pay", lop0 - lop1 === 4.5, `${lop0} -> ${lop1}`);
  check("deciding it again changes nothing", !(await decide(P.tl, r1)).ok);

  r = await askFor(P.asha, [W[5], W[6]]);
  const noWhy = await decide(P.tl, r.j.id, "rejected"), rej = await decide(P.tl, r.j.id, "rejected", "You were away");
  check("rejecting needs a reason and marks nothing", !noWhy.ok && rej.ok && !(await att(P.asha, W[5])) && (await monthOfP(P.asha)).askable.includes(W[5]), JSON.stringify({ noWhy, rej }));
  r = await askFor(P.asha, [W[5]]);
  const cx = await call(P.asha, "POST", `/api/requests/${r.j.id}/cancel`);
  check("a waiting request can be cancelled, and the day asked for again", cx.status === 200 && (await monthOfP(P.asha)).asked.length === 0, `${cx.status} ${cx.j.error}`);
  r = await askFor(P.asha, [W[5]]);
  await C("companies").updateOne({ _id: cid }, { $set: { lockedMonths: [pm] } });
  const lk = [await decide(P.tl, r.j.id), await askFor(P.asha, [W[6]]), await mark(P.hr, W[6], [[P.asha, "P"]])];
  check("a month locked for payroll stays as it is", !lk[0].ok && /locked/.test(lk[0].error) && lk[1].status === 423 && lk[2].status === 423 && !(await att(P.asha, W[5])), JSON.stringify([lk[0], lk[1].status, lk[2].status]));
  await C("companies").updateOne({ _id: cid }, { $set: { lockedMonths: [] } });

  r = await askFor(P.tl, [W[0]]);
  const up = await decide(P.dm, r.j.id);
  check("a team lead's own request goes one level up", r.j.to === "Dept Head" && up.ok && (await att(P.tl, W[0]))?.bn === "Dept Head", JSON.stringify({ to: r.j.to, up }));
  r = await call(P.hr, "POST", "/api/approval-policies", { name: "Many missed days", type: "att", minAmount: 3, steps: ["line_manager", "hr"] });
  const big = (await askFor(P.ravi, W.slice(0, 4))).j.id, s1 = await decide(P.tl, big), half = await att(P.ravi, W[0]), s2 = await decide(P.hr, big);
  check("HR can add a second step for many days: marked only after the last approval", r.status === 200 && s1.ok && !half && s2.ok && (await att(P.ravi, W[0]))?.bn === "HR Login", JSON.stringify({ p: r.j, s1, half, s2 }));
  check("asking and deciding are in the audit log", (await C("audits").countDocuments({ cid, e: "attendance", a: { $in: ["create", "approve", "reject", "cancel"] } })) >= 10);

  console.log("\n[5] Team leave");
  r = await call(P.ravi, "POST", "/api/requests", { ty: "leave", c: "CL", from: plus(today, 1), to: plus(today, 1), why: "Personal" });
  const wanted = r.status === 200; // tomorrow may be a Sunday or next year: then there is just nothing waiting
  let t = (await call(P.tl, "GET", `/api/team/leave?y=${today.slice(0, 4)}`)).j;
  check("a team lead sees their people's leave and what is left", eq(t.people?.map((x) => x.name), ["Asha", "Away Today", "Ravi"]) && t.items.some((x) => x.name === "Away Today" && x.st === "approved" && x.by === "Team Lead") && t.people[1].bal.find((b) => b.c === "CL")?.left === 11, JSON.stringify(t.people?.[1]));
  check("no salary here either", !/basic|gross|"acc"|"pan"/i.test(JSON.stringify(t)));
  t = (await call(P.om, "GET", "/api/team/leave")).j;
  check("another branch's manager sees none of it", eq(t.people, []) && eq(t.items, []), JSON.stringify(t));
  if (wanted) { d1 = await decide(P.tl, r.j.id); check("the team lead approves leave", d1.ok, JSON.stringify(d1)); }
} catch (e) {
  fail++; console.log("  FAIL  the suite stopped:", e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (!keep) await db.dropDatabase();
  await mongoose.disconnect();
  process.exitCode = fail ? 1 : 0;
}
