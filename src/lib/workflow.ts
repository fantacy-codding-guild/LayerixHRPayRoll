import { ApprovalPolicy, Att, Company, Delegation, Req, Role, User, UserRole } from "./models";
import { pushTo } from "./push";
import { amountOf, DEFAULT_STEPS, matchPolicy, personStepActor, resolveSteps, type Delegation as Deleg, type Policy, type ReqType, type Snap } from "./approvals";
import { holdsRole, type Actor } from "./permissions";
import { applyReview, approvedTotal, type Line, type LineDecision } from "./expenses";
import { loadActor, loadUnits, targetOf } from "./org";
import { HttpError } from "./api";
import { isManagerOf } from "./scope";
import { fyOf, isDate, monthOf, todayIST } from "./dates";
import { leaveDays, loanOutstanding } from "./payroll";
import { APP_URL, layout, mailOn, sendMail } from "./mail";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

import { HELP_CATS, REIMB_CATS, TYPE_LABEL } from "./consts";
import { onApproved } from "./payables";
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

  const steps = ty === "help" ? [{ r: "hr" }] : await snapshotSteps(emp, ty as ReqType, d);
  const r = await Req.create({ cid: emp.cid, uid: emp._id, ty, st: ty === "help" ? "open" : "pending", d, steps });
  void notifyNext(r, emp);
  return r;
}

// ---------------- approval chain (Phase 2) ----------------
/** Old-style managers the reporting chain can't see: an explicit mgr, or an mscope manager of the person's dept / branch. */
async function hasLegacyMgr(emp: A) {
  return !!(emp.mgr ||
    (emp.dept && (await User.exists({ cid: emp.cid, mscope: "dept", dept: emp.dept, exited: { $ne: true }, _id: { $ne: emp._id } }))) ||
    (emp.branch && (await User.exists({ cid: emp.cid, mscope: "branch", branch: emp.branch, exited: { $ne: true }, _id: { $ne: emp._id } }))));
}

/** Picks the policy, resolves every step to a concrete approver NOW, and stores them on the request (the snapshot). */
export async function snapshotSteps(emp: A, ty: ReqType, d: A) {
  const policies = (await ApprovalPolicy.find({ cid: emp.cid, type: ty, active: true }).lean()).map((p: A) => ({
    ...p, branchId: p.branchId ? String(p.branchId) : null, deptId: p.deptId ? String(p.deptId) : null,
  })) as Policy[];
  const kinds = matchPolicy(policies, { type: ty, amount: amountOf(ty, d), branchId: emp.branchId ? String(emp.branchId) : null, deptId: emp.deptId ? String(emp.deptId) : null })?.steps ?? DEFAULT_STEPS[ty];
  const person = { id: String(emp._id), mgr: emp.mgr ? String(emp.mgr) : null, teamId: emp.teamId ? String(emp.teamId) : null, deptId: emp.deptId ? String(emp.deptId) : null, branchId: emp.branchId ? String(emp.branchId) : null };
  const snaps: Snap[] = resolveSteps(kinds, person, await loadUnits(emp.cid), { legacyMgr: await hasLegacyMgr(emp) });
  const names = new Map((await User.find({ _id: { $in: snaps.filter((s) => s.uid).map((s) => s.uid) } }).select("name").lean()).map((u: A) => [String(u._id), u.name]));
  const now = new Date();
  return snaps.map((s, i) => ({ ...s, un: s.uid ? names.get(s.uid) : undefined, since: i === 0 ? now : undefined }));
}

/** Everything canAct needs about the actor, loaded once per request (or once per inbox). */
export type ActCtx = { actor: Actor; delegations: Deleg[]; today: string };
export async function actCtx(u: A): Promise<ActCtx> {
  const today = todayIST();
  const list = await Delegation.find({ cid: u.cid, toUid: u._id, fromDate: { $lte: today }, toDate: { $gte: today } }).lean();
  return { actor: await loadActor(u), today, delegations: list.map((x: A) => ({ fromUid: String(x.fromUid), toUid: String(x.toUid), fromDate: x.fromDate, toDate: x.toDate, types: x.types })) };
}

const overdue = (r: A, step: A, days: number) => (Date.now() - new Date(step.since ?? r.createdAt).getTime()) / 86400e3 >= days;

/** May this person decide the current step? Returns who they act for when acting as a delegate. */
export function canActOn(u: A, r: A, emp: A, ctx: ActCtx, escalateDays = 3): { ok: boolean; onBehalfOf?: string } {
  if (String(u._id) === String(r.uid)) return { ok: false }; // maker is never the checker
  const target = targetOf(emp);
  const isHr = holdsRole(ctx.actor, "hr_admin", target);
  if (r.ty === "help") return { ok: u.role === "hr" || isHr };
  if (r.st !== "pending") return { ok: false };
  const step = r.steps.find((s: A) => s.st === "pending");
  if (!step) return { ok: false };
  if (step.uid) {
    const p = personStepActor(String(u._id), { r: step.r, uid: String(step.uid) }, String(r.uid), ctx.delegations, ctx.today, r.ty);
    if (p.ok) return p;
    return { ok: isHr && overdue(r, step, escalateDays) }; // HR may step in when an approver is slow
  }
  if (step.role) return { ok: holdsRole(ctx.actor, step.role, target) };
  if (step.r === "hr") return { ok: isHr };                 // requests raised before Phase 2
  if (isManagerOf(u, emp)) return { ok: true };             // legacy "mgr" step
  return { ok: isHr && overdue(r, step, escalateDays) };
}
export const canAct = (u: A, r: A, emp: A, ctx: ActCtx, escalateDays = 3) => canActOn(u, r, emp, ctx, escalateDays).ok;

/**
 * Records a decision atomically: the update only matches while this exact step is still pending, so two approvers acting at
 * the same moment produce one decision and one clear error.
 */
export async function decide(actor: A, r: A, emp: A, decision: "approved" | "rejected", note: string, co: A, lineDecisions: LineDecision[] = []) {
  const ctx = await actCtx(actor);
  const can = canActOn(actor, r, emp, ctx, co?.mail?.escalateDays ?? 3);
  if (!can.ok) throw new HttpError(403, "You can't act on this request");
  if (decision === "rejected" && note.trim().length < 3) throw new HttpError(400, "Please give a reason for rejecting");
  const i = r.steps.findIndex((s: A) => s.st === "pending");
  const now = new Date();
  const set: A = { [`steps.${i}.st`]: decision, [`steps.${i}.by`]: actor._id, [`steps.${i}.bn`]: actor.name, [`steps.${i}.at`]: now, [`steps.${i}.nt`]: note.slice(0, 300) };
  if (can.onBehalfOf) { set[`steps.${i}.obo`] = can.onBehalfOf; set[`steps.${i}.oboN`] = r.steps[i].un; }
  let st = r.st;
  if (r.ty === "help") st = "closed";
  else if (decision === "rejected") st = "rejected";
  else if (!r.steps.slice(i + 1).some((s: A) => s.st === "pending")) {
    if (r.ty === "leave") for (const m of new Set([monthOf(r.d.from), monthOf(r.d.to)])) assertUnlocked(co, m as string);
    st = "approved";
  } else set[`steps.${i + 1}.since`] = now;
  set.st = st;
  // Expense claims: per-line review goes into the SAME atomic update as the step decision
  const push: A = {};
  if (r.ty === "exp" && decision === "approved") {
    const before: Line[] = (r.d.lines ?? []).map((l: A) => ({ id: l.id, amount: l.amount, apAmt: l.apAmt ?? l.amount, apSt: l.apSt ?? "pending" }));
    let after: Line[];
    try { after = applyReview(before, lineDecisions); } catch (e) { throw new HttpError(400, (e as Error).message); }
    if (approvedTotal(after) <= 0) throw new HttpError(400, "Every line is rejected. Reject the claim instead.");
    // claimed = amount; apAmt / apSt / apBy / apAt = the latest approver's outcome for that line (the ledger pays apAmt)
    after.forEach((l, j) => Object.assign(set, { [`d.lines.${j}.apAmt`]: l.apAmt, [`d.lines.${j}.apSt`]: l.apSt, [`d.lines.${j}.apBy`]: actor._id, [`d.lines.${j}.apByN`]: actor.name, [`d.lines.${j}.apAt`]: now }));
    set["d.apAmt"] = approvedTotal(after);
    const changes = lineDecisions.filter((x) => x.action !== "approve").map((x) => {
      const b = before.find((l) => l.id === x.id)!, a = after.find((l) => l.id === x.id)!;
      return { id: x.id, action: a.apSt === "rejected" ? "reject" : "reduce", from: b.apAmt, to: a.apAmt, note: (x.note ?? "").slice(0, 200) };
    });
    if (changes.length) push["d.rev"] = { step: i, by: actor._id, bn: actor.name, at: now, changes };
  } else if (r.ty === "exp" && lineDecisions.length) throw new HttpError(400, "Line decisions apply only when approving");
  const out = await Req.findOneAndUpdate({ _id: r._id, st: r.st, [`steps.${i}.st`]: "pending" }, { $set: set, ...(Object.keys(push).length ? { $push: push } : {}) }, { new: true });
  if (!out) throw new HttpError(409, "Someone else has already decided this request. Refresh to see the latest.");
  if (out.st === "approved") await onApproved(out, actor); // final approval: the item now appears in the payables ledger
  void notifyDecision(out, emp);
  if (out.st === "pending") void notifyNext(out, emp);
  return Object.assign(out, { onBehalfOf: can.onBehalfOf });
}

// ---------------- notifications ----------------
export async function notifyNext(r: A, emp: A) {
  try {
    if (!(await mailOn(emp.cid, "approvals"))) return;
    const step = r.steps.find((s: A) => s.st === "pending");
    if (!step) return;
    let to: string[] = [];
    if (step.uid) {
      const today = todayIST();
      const dg = await Delegation.find({ cid: emp.cid, fromUid: step.uid, fromDate: { $lte: today }, toDate: { $gte: today } }).select("toUid types").lean();
      const ids = [step.uid, ...dg.filter((x: A) => !x.types?.length || x.types.includes(r.ty)).map((x: A) => x.toUid)];
      to = (await User.find({ _id: { $in: ids }, active: true, exited: { $ne: true } }).select("email").lean()).map((u: A) => u.email);
    } else if (step.role && step.role !== "hr_admin") to = await roleHolderEmails(emp.cid, step.role);
    else if (step.r === "hr" || step.role === "hr_admin") to = (await User.find({ cid: emp.cid, role: "hr", active: true }).select("email").lean()).map((u: A) => u.email);
    else {
      const ors: A[] = [];
      if (emp.mgr) ors.push({ _id: emp.mgr });
      if (emp.dept) ors.push({ mscope: "dept", dept: emp.dept });
      if (emp.branch) ors.push({ mscope: "branch", branch: emp.branch });
      if (ors.length) to = (await User.find({ cid: emp.cid, exited: { $ne: true }, active: true, _id: { $ne: emp._id }, $or: ors }).select("email").lean()).map((u: A) => u.email);
    }
    await sendMail(to, `${TYPE_LABEL[r.ty]} request from ${emp.name}`,
      layout("Approval needed", `${emp.name} submitted a ${TYPE_LABEL[r.ty].toLowerCase()} request.`, summary(r), { label: "Review request", path: "/approvals" }), { cid: emp.cid });
  } catch (e) { console.error("notifyNext", e); }
}

/** Emails of people holding a role through an assignment (plus legacy finance users for the finance role). */
async function roleHolderEmails(cid: unknown, role: string) {
  const r: A = await Role.findOne({ cid, ...(/^[0-9a-f]{24}$/.test(role) ? { _id: role } : { key: role }) }).select("_id").lean();
  const uids = r ? (await UserRole.find({ cid, roleId: r._id }).select("uid").lean()).map((x: A) => x.uid) : [];
  const or: A[] = [{ _id: { $in: uids } }];
  if (role === "finance") or.push({ role: "fin" }, { fin: true });
  return (await User.find({ cid, active: true, exited: { $ne: true }, $or: or }).select("email").lean()).map((u: A) => u.email);
}

export async function notifyDecision(r: A, emp: A) {
  try {
    const label = r.st === "rejected" ? "was rejected" : r.st === "approved" ? "was approved" : r.st === "closed" ? "was resolved" : "has an update";
    void pushTo([emp._id], { title: `Your ${TYPE_LABEL[r.ty].toLowerCase()} request ${label}`, body: "Open the app for the details.", link: r.ty === "help" ? "/me/helpdesk" : `/me/${r.ty === "leave" ? "leave" : r.ty === "reimb" ? "reimbursements" : "loans"}` });
    if (!(await mailOn(emp.cid, "approvals"))) return;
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
