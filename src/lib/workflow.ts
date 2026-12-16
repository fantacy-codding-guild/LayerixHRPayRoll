import { Att, Company, Req, User } from "./models";
import { HttpError } from "./api";
import { isManagerOf } from "./scope";
import { fyOf, isDate, monthOf, todayIST } from "./dates";
import { leaveDays, loanOutstanding } from "./payroll";
import { APP_URL, layout, mailOn, sendMail } from "./mail";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

import { HELP_CATS, REIMB_CATS, TYPE_LABEL } from "./consts";
export { HELP_CATS, REIMB_CATS, TYPE_LABEL };

export const DEFAULT_LEAVE = [
  { c: "CL", n: "Casual leave", q: 12, p: "cl" },
  { c: "ML", n: "Medical leave", q: 6, p: "ml" },
  { c: "LOP", n: "Leave without pay", q: 365, p: "lop" },
];
export const leaveTypesOf = (co: A) => (co?.leaveTypes?.length ? co.leaveTypes.map((x: A) => ({ c: x.c, n: x.n, q: x.q, p: x.p })) : DEFAULT_LEAVE);
export const holidayDates = (co: A, branch?: string) => (co?.holidays ?? []).filter((h: A) => !h.br || h.br === branch).map((h: A) => h.d as string);
export const weeklyOffOf = (co: A): number[] => (co?.weeklyOff?.length ? [...co.weeklyOff] : [0]);

export const isLocked = (co: A, m: string) => (co?.lockedMonths ?? []).includes(m);
export function assertUnlocked(co: A, m: string) {
  if (isLocked(co, m)) throw new HttpError(423, `${m} is locked. Ask HR to unlock it first.`);
}

// ---------------- leave balance ----------------
export async function leaveUsed(uid: unknown, code: string, year: string) {
  const list = await Req.find({ uid, ty: "leave", st: { $in: ["pending", "approved"] }, "d.c": code, "d.from": { $gte: `${year}-01-01`, $lte: `${year}-12-31` } }).select("d").lean();
  return list.reduce((a: number, r: A) => a + (r.d?.days || 0), 0);
}

export async function leaveBalances(emp: A, co: A, year: string) {
  const out = [];
  for (const t of leaveTypesOf(co)) {
    const used = await leaveUsed(emp._id, t.c, year);
    out.push({ ...t, used, left: t.p === "lop" ? null : Math.max(0, t.q - used) });
  }
  return out;
}

// ---------------- create ----------------
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function createRequest(emp: A, ty: string, raw: A) {
  const co = await Company.findById(emp.cid);
  if (!co) throw new HttpError(404, "Company not found");
  const pol = co.policy ?? {};
  let d: A;

  if (ty === "leave") {
    const types = leaveTypesOf(co);
    const t = types.find((x: A) => x.c === raw.c);
    if (!t) throw new HttpError(400, "Choose a leave type");
    const from = raw.from, to = raw.to || raw.from;
    if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, "Check the leave dates");
    if (from < `${todayIST().slice(0, 4)}-01-01`) throw new HttpError(400, "Leave in a previous year can't be requested here");
    if (to > `${Number(from.slice(0, 4)) + 1}-12-31`) throw new HttpError(400, "Leave range is too long");
    const half = raw.half === "am" || raw.half === "pm" ? raw.half : "";
    if (half && from !== to) throw new HttpError(400, "A half day must be a single date");
    for (const m of new Set([monthOf(from), monthOf(to)])) assertUnlocked(co, m);
    const days = leaveDays(from, to, half, weeklyOffOf(co), holidayDates(co, emp.branch));
    if (days <= 0) throw new HttpError(400, "These dates are all holidays or weekly offs, no leave is needed");
    const clash = await Req.exists({ uid: emp._id, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: to }, "d.to": { $gte: from } });
    if (clash) throw new HttpError(409, "You already have leave in this period");
    if (t.p !== "lop") {
      const used = await leaveUsed(emp._id, t.c, from.slice(0, 4));
      if (used + days > t.q) throw new HttpError(400, `Not enough ${t.n}: ${Math.max(0, t.q - used)} day(s) left, you asked for ${days}`);
    }
    d = { c: t.c, from, to, half, days, why: str(raw.why, 300) };
  } else if (ty === "reimb") {
    if (!REIMB_CATS.includes(raw.cat)) throw new HttpError(400, "Choose a category");
    const amt = Math.round(Number(raw.amt) * 100) / 100;
    if (!(amt > 0) || amt > 1000000) throw new HttpError(400, "Enter a valid amount");
    if (!isDate(raw.date) || raw.date > todayIST()) throw new HttpError(400, "Enter the bill date (not in the future)");
    const age = (Date.parse(todayIST()) - Date.parse(raw.date)) / 86400e3;
    if (age > (pol.claimDays ?? 30)) throw new HttpError(400, `Claims must be raised within ${pol.claimDays ?? 30} days of the bill date`);
    const billNo = str(raw.billNo, 40);
    if (amt > (pol.billAbove ?? 500) && !billNo) throw new HttpError(400, `A bill number is required above Rs ${pol.billAbove ?? 500}`);
    if (billNo && (await Req.exists({ cid: emp.cid, ty: "reimb", st: { $nin: ["rejected", "cancelled"] }, "d.billNo": billNo, "d.amt": amt })))
      throw new HttpError(409, "This bill number and amount already exist in another claim");
    d = { cat: raw.cat, amt, date: raw.date, billNo, note: str(raw.note, 300) };
  } else if (ty === "loan") {
    const kind = raw.kind === "advance" ? "advance" : "loan";
    const amt = Math.round(Number(raw.amt));
    const months = kind === "advance" ? 1 : Math.round(Number(raw.months));
    const gross = (emp.basic || 0) + (emp.hra || 0) + (emp.ta || 0) + (emp.sp || 0);
    if (!(amt > 0)) throw new HttpError(400, "Enter a valid amount");
    if (!(months >= 1 && months <= (pol.loanMonths ?? 24))) throw new HttpError(400, `Repayment must be 1 to ${pol.loanMonths ?? 24} months`);
    const cap = gross * (pol.loanMultiple ?? 3);
    if (gross > 0 && amt > cap) throw new HttpError(400, `The maximum is ${pol.loanMultiple ?? 3} x monthly gross (Rs ${Math.round(cap)})`);
    const open = await Req.find({ uid: emp._id, ty: "loan", st: { $in: ["pending", "approved", "paid"] } }).select("d st").lean();
    const thisMonth = todayIST().slice(0, 7);
    if (open.some((r: A) => r.st !== "paid" || loanOutstanding(r, thisMonth) > 0)) throw new HttpError(409, "You already have an open loan or advance");
    d = { kind, amt, months, emi: Math.ceil(amt / months), why: str(raw.why, 300) };
  } else if (ty === "help") {
    if (!HELP_CATS.includes(raw.cat)) throw new HttpError(400, "Choose a topic");
    const sub = str(raw.sub, 120), body = str(raw.body, 2000);
    if (sub.length < 3 || body.length < 5) throw new HttpError(400, "Add a subject and describe your question");
    d = { cat: raw.cat, sub, body };
  } else throw new HttpError(400, "Unknown request type");

  const hasMgr = ty !== "help" && !!(emp.mgr ||
    (emp.dept && (await User.exists({ cid: emp.cid, mscope: "dept", dept: emp.dept, exited: { $ne: true }, _id: { $ne: emp._id } }))) ||
    (emp.branch && (await User.exists({ cid: emp.cid, mscope: "branch", branch: emp.branch, exited: { $ne: true }, _id: { $ne: emp._id } }))));
  const steps = ty === "help" ? [{ r: "hr" }] : ty === "leave" ? [{ r: hasMgr ? "mgr" : "hr" }] : hasMgr ? [{ r: "mgr" }, { r: "hr" }] : [{ r: "hr" }];
  const r = await Req.create({ cid: emp.cid, uid: emp._id, ty, st: ty === "help" ? "open" : "pending", d, steps });
  void notifyNext(r, emp);
  return r;
}

// ---------------- who can act ----------------
export function canAct(actor: A, r: A, emp: A, escalateDays = 3) {
  if (String(actor._id) === String(r.uid)) return false; // maker is never the checker
  if (r.ty === "help") return actor.role === "hr";
  if (r.st !== "pending") return false;
  const step = r.steps.find((s: A) => s.st === "pending");
  if (!step) return false;
  if (step.r === "hr") return actor.role === "hr";
  if (isManagerOf(actor, emp)) return true;
  if (actor.role === "hr") return (Date.now() - new Date(r.createdAt).getTime()) / 86400e3 >= escalateDays; // HR may step in when a manager is slow
  return false;
}

export async function decide(actor: A, r: A, emp: A, decision: "approved" | "rejected", note: string, co: A) {
  if (!canAct(actor, r, emp, co?.mail?.escalateDays ?? 3)) throw new HttpError(403, "You can't act on this request");
  if (decision === "rejected" && note.trim().length < 3) throw new HttpError(400, "Please give a reason for rejecting");
  const step = r.steps.find((s: A) => s.st === "pending");
  step.st = decision; step.by = actor._id; step.bn = actor.name; step.at = new Date(); step.nt = note.slice(0, 300);
  if (r.ty === "help") { r.st = "closed"; }
  else if (decision === "rejected") r.st = "rejected";
  else if (!r.steps.some((s: A) => s.st === "pending")) {
    if (r.ty === "leave") for (const m of new Set([monthOf(r.d.from), monthOf(r.d.to)])) assertUnlocked(co, m as string);
    r.st = "approved";
  }
  await r.save();
  void notifyDecision(r, emp);
  if (r.st === "pending") void notifyNext(r, emp);
  return r;
}

// ---------------- notifications ----------------
export async function notifyNext(r: A, emp: A) {
  try {
    if (!(await mailOn(emp.cid, "approvals"))) return;
    const step = r.steps.find((s: A) => s.st === "pending");
    if (!step) return;
    let to: string[] = [];
    if (step.r === "hr") to = (await User.find({ cid: emp.cid, role: "hr", active: true }).select("email").lean()).map((u: A) => u.email);
    else {
      const ors: A[] = [];
      if (emp.mgr) ors.push({ _id: emp.mgr });
      if (emp.dept) ors.push({ mscope: "dept", dept: emp.dept });
      if (emp.branch) ors.push({ mscope: "branch", branch: emp.branch });
      if (ors.length) to = (await User.find({ cid: emp.cid, exited: { $ne: true }, active: true, _id: { $ne: emp._id }, $or: ors }).select("email").lean()).map((u: A) => u.email);
    }
    const hr = step.r === "hr";
    await sendMail(to, `${TYPE_LABEL[r.ty]} request from ${emp.name}`,
      layout("Approval needed", `${emp.name} submitted a ${TYPE_LABEL[r.ty].toLowerCase()} request.`, summary(r), { label: "Review request", path: "/approvals" }), { cid: emp.cid });
  } catch (e) { console.error("notifyNext", e); }
}

export async function notifyDecision(r: A, emp: A) {
  try {
    if (!(await mailOn(emp.cid, "approvals"))) return;
    const label = r.st === "rejected" ? "was rejected" : r.st === "approved" ? "was approved" : r.st === "closed" ? "was resolved" : "has an update";
    const last = [...r.steps].reverse().find((s: A) => s.st !== "pending");
    await sendMail(emp.email, `Your ${TYPE_LABEL[r.ty].toLowerCase()} request ${label}`,
      layout(`Request ${label}`, last?.nt ? `Note: ${last.nt}` : "You can see the details in the portal.", summary(r), { label: "Open portal", path: r.ty === "help" ? "/me/helpdesk" : `/me/${r.ty === "leave" ? "leave" : r.ty === "reimb" ? "reimbursements" : "loans"}` }), { cid: emp.cid });
  } catch (e) { console.error("notifyDecision", e); }
}

export function summary(r: A): [string, string][] {
  const d = r.d || {};
  if (r.ty === "leave") return [["Type", d.c], ["From", d.from], ["To", d.to], ["Days", String(d.days)]];
  if (r.ty === "reimb") return [["Category", d.cat], ["Amount", `Rs ${d.amt}`], ["Bill date", d.date], ["Bill no.", d.billNo || "-"]];
  if (r.ty === "loan") return [["Kind", d.kind], ["Amount", `Rs ${d.amt}`], ["Months", String(d.months)], ["EMI", `Rs ${d.emi}`]];
  return [["Topic", d.cat], ["Subject", d.sub]];
}

// ---------------- attendance rules ----------------
export const ATT_STATUS = ["P", "WFH", "CS", "HD", "A"];
export const validTime = (t: unknown) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export async function attendanceWindowOk(co: A, d: string, role: "self" | "mgr" | "hr") {
  const today = todayIST();
  if (!isDate(d)) throw new HttpError(400, "Invalid date");
  if (d > today) throw new HttpError(400, "You can't mark a future date");
  assertUnlocked(co, monthOf(d));
  const back = (Date.parse(today) - Date.parse(d)) / 86400e3;
  if (role === "self" && back > (co.policy?.attDays ?? 2)) throw new HttpError(400, `You can mark attendance up to ${co.policy?.attDays ?? 2} day(s) back. Ask your manager for older days.`);
  if (role === "mgr") {
    if (d >= today) throw new HttpError(400, "Managers can fill missed days only after the day is over");
    if (back > (co.policy?.mgrDays ?? 7)) throw new HttpError(400, `Managers can fill days up to ${co.policy?.mgrDays ?? 7} days back. Ask HR for older days.`);
  }
}
export { fyOf, Att };
