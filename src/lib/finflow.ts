/**
 * Phase 6 (F26): the monthly hand-off from (branch) HR to Finance.
 *
 *   HR submits a month for a branch -> the pre-payroll check runs; the totals are kept; the payslips freeze
 *   Finance confirms                -> the payslips are published and enter the payables ledger (paid through Phase 4)
 *   Finance returns it (with why)   -> the payslips unfreeze for HR to fix and submit again
 *   every salary in it paid         -> settled; HR is told
 *
 * Finance's notice carries totals and a link, never the register itself (the register sits behind sign-in).
 */
import { Company, PaySub, Payslip, User, Branch } from "./models";
import { pushTo } from "./push";
import { HttpError } from "./api";
import type { SessionUser } from "./auth";
import { can, hasCompanyWide, type Actor } from "./permissions";
import { loadActor } from "./org";
import { payAccessFor } from "./payscope";
import { assertPublishable, precheck } from "./precheck";
import { claimInSalaryMsg, claimLikeEarnings } from "./separation";
import { assertSlipsFree, syncSlips } from "./payables";
import { isLocked } from "./workflow";
import { audit } from "./audit";
import { layout, mailOn, sendBatch, sendMail } from "./mail";
import { monthName } from "./fmt";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const OPEN = ["submitted", "confirmed"];
export const SUB_LABEL: Record<string, string> = { submitted: "With Finance", withdrawn: "Withdrawn", returned: "Returned by Finance", confirmed: "Confirmed by Finance", settled: "Paid" };

/** Payslips submitted to or confirmed by Finance can't be edited, re-synced or (un)published by HR. */
export function assertNotWithFinance(slips: { finSt?: string }[]) {
  const s = slips.find((x) => x.finSt && OPEN.includes(x.finSt));
  if (s) throw new HttpError(409, s.finSt === "submitted"
    ? "This payroll is with Finance. Withdraw the submission (or ask Finance to return it) to change it."
    : "Finance has confirmed this payroll. Ask Finance to reopen it to change it.");
}

/** With "Finance confirms payroll" on, HR can't publish directly: the payslips go through a submission. */
export function assertPublishAllowed(co: A, slips: { finSt?: string; pub?: boolean }[]) {
  if (co?.finFlow && slips.some((s) => !s.pub)) throw new HttpError(409, "Finance confirms payroll in this company: use Submit to Finance instead of publishing.");
}

export const totalsOf = (slips: A[]) => {
  const t = { gross: 0, ded: 0, net: 0, er: 0, ctc: 0 };
  for (const s of slips) {
    t.gross += s.gross || 0; t.net += s.net || 0; t.ctc += s.ctc || 0;
    t.er += (s.pfR || 0) + (s.esiR || 0) + (s.adm || 0) + (s.edli || 0) + (s.lwfR || 0);
  }
  t.ded = t.gross - t.net;
  return t;
};

// ---------------- HR side ----------------

/** Branches with draft payslips this month, in the person's reach, and the state of each submission. */
export async function submitOverview(u: SessionUser, m: string) {
  const actor = await loadActor(u);
  const a = await payAccessFor(u, actor);
  const slips: A[] = await Payslip.find(a.slips({ m })).select("uid net pub finSt finRef").lean();
  const emps: A[] = await User.find({ _id: { $in: slips.map((s) => s.uid) } }).select("branchId branch").lean();
  const br = new Map(emps.map((e) => [String(e._id), e]));
  const names = new Map(((await Branch.find({ cid: u.cid }).select("name").lean()) as A[]).map((b) => [String(b._id), b.name]));
  const units = new Map<string, { key: string; name: string; draft: number; withFin: number; pub: number }>();
  for (const s of slips) {
    const e: A = br.get(String(s.uid)) ?? {};
    const key = e.branchId ? String(e.branchId) : "none";
    const u0 = units.get(key) ?? { key, name: e.branchId ? names.get(String(e.branchId)) ?? e.branch ?? "Branch" : "No branch", draft: 0, withFin: 0, pub: 0 };
    if (s.finSt && OPEN.includes(s.finSt)) u0.withFin++; else if (s.pub) u0.pub++; else u0.draft++;
    units.set(key, u0);
  }
  const subs: A[] = await PaySub.find({ cid: u.cid, m, ...(a.all ? {} : { uids: { $in: a.uids ?? [] } }) }).sort({ createdAt: -1 }).limit(50).lean();
  const co: A = await Company.findById(u.cid).select("finFlow lockedMonths").lean();
  return { m, all: a.all, finFlow: !!co?.finFlow, locked: isLocked(co, m), units: [...units.values()].sort((x, y) => x.name.localeCompare(y.name)), subs: subs.map(view) };
}

/** Send one branch's draft payslips for the month (or all of them, company-wide staff only) to Finance. */
export async function submitPayroll(u: SessionUser, d: { m: string; unit: string; note?: string }) {
  const actor = await loadActor(u);
  const a = await payAccessFor(u, actor);
  const co: A = await Company.findById(u.cid).lean();
  if (isLocked(co, d.m)) throw new HttpError(423, `${d.m} is locked`);
  let unitQ: A, unitName: string, branchId: A = undefined;
  if (d.unit === "all") {
    if (!a.all) throw new HttpError(403, "Only company-wide payroll staff can submit every branch at once");
    unitQ = {}; unitName = "All branches";
  } else if (d.unit === "none") {
    unitQ = { $or: [{ branchId: null }, { branchId: { $exists: false } }] }; unitName = "No branch";
  } else {
    const b: A = await Branch.findOne({ _id: /^[0-9a-f]{24}$/.test(d.unit) ? d.unit : null, cid: u.cid }).lean();
    if (!b || !can(actor, "payroll.run", { branchId: String(b._id), branch: b.name })) throw new HttpError(404, "Branch not found");
    unitQ = { branchId: b._id }; unitName = b.name; branchId = b._id;
  }
  const uids = (await User.find({ cid: u.cid, ...unitQ, ...a.emps() }).select("_id").lean()).map((e: A) => e._id);
  const slips: A[] = await Payslip.find(a.slips({ m: d.m, uid: { $in: uids }, pub: { $ne: true }, finSt: { $nin: OPEN } })).lean();
  if (!slips.length) throw new HttpError(400, "Nothing to submit: no draft payslips for this branch and month. Generate them first.");
  const claimy = slips.flatMap((s) => claimLikeEarnings(s.ex));
  if (claimy.length) throw new HttpError(400, claimInSalaryMsg([...new Set(claimy)]));
  const people = [...new Set(slips.map((s) => String(s.uid)))];
  await assertPublishable(u.cid, d.m, people); // the error guard: blockers stop the submission
  const check = await precheck(u.cid, d.m, people);

  const sub = await PaySub.create({
    cid: u.cid, m: d.m, branchId, unit: unitName, slips: slips.map((s) => s._id), uids: people, n: people.length,
    totals: totalsOf(slips), warn: check.warnings.reduce((n: number, w: A) => n + w.people.length, 0), note: d.note?.trim() || undefined,
    by: u._id, bn: u.name, at: new Date(),
  });
  // freeze: only payslips still free; if anything changed underneath, undo
  const r = await Payslip.updateMany({ _id: { $in: sub.slips }, pub: { $ne: true }, finSt: { $nin: OPEN } }, { $set: { finSt: "submitted", finRef: sub._id }, $inc: { __v: 1 } });
  if (r.modifiedCount !== slips.length) {
    await Payslip.updateMany({ finRef: sub._id }, { $unset: { finSt: 1, finRef: 1 } });
    await PaySub.deleteOne({ _id: sub._id });
    throw new HttpError(409, "Some payslips changed while submitting. Reload and try again.");
  }
  await audit(u, "submit", "payroll", sub._id, `${d.m} ${unitName}: ${sub.n} people, net Rs ${sub.totals.net} sent to Finance`);
  await tellFinance(u, sub);
  return view(sub.toObject());
}

/** The submitter (or company-wide payroll staff) takes it back before Finance decides. */
export async function withdrawPayroll(u: SessionUser, id: string) {
  const actor = await loadActor(u);
  const sub: A = await subFor(u, id);
  const mine = String(sub.by) === String(u._id);
  if (!mine && !hasCompanyWide(actor, "payroll.run")) throw new HttpError(403, "Only the person who submitted it can withdraw it");
  if (sub.st !== "submitted") throw new HttpError(409, `It is already ${SUB_LABEL[sub.st]?.toLowerCase() ?? sub.st}`);
  const r = await PaySub.updateOne({ _id: sub._id, st: "submitted" }, { $set: { st: "withdrawn", dby: u._id, dbn: u.name, dat: new Date() } });
  if (!r.modifiedCount) throw new HttpError(409, "Finance has just decided on it. Reload.");
  await Payslip.updateMany({ finRef: sub._id, finSt: "submitted" }, { $unset: { finSt: 1, finRef: 1 }, $inc: { __v: 1 } });
  await audit(u, "withdraw", "payroll", sub._id, `${sub.m} ${sub.unit}: submission withdrawn`);
  return { st: "withdrawn" };
}

// ---------------- Finance side ----------------

const unitTarget = (sub: A) => (sub.branchId ? { branchId: String(sub.branchId), branch: sub.unit } : null);
/** May this person see / decide on this submission? A branch submission needs the permission over that branch. */
function covers(actor: Actor, perm: "payable.view" | "payment.release", sub: A) {
  const t = unitTarget(sub);
  return t ? can(actor, perm, t) : hasCompanyWide(actor, perm);
}

export async function financeRights(u: SessionUser) {
  const actor = await loadActor(u);
  return { actor, view: can(actor, "payable.view") || can(actor, "payment.release"), decide: can(actor, "payment.release") };
}

/** Submissions Finance can see, newest first, with what needs a decision on top. */
export async function listSubs(u: SessionUser, f: { st?: string; m?: string }) {
  const { actor, view: canView, decide } = await financeRights(u);
  if (!canView) throw new HttpError(403, "Not allowed");
  const q: A = { cid: u.cid, ...(f.m ? { m: f.m } : {}), ...(f.st ? { st: f.st } : { st: { $ne: "withdrawn" } }) };
  const rows: A[] = (await PaySub.find(q).sort({ at: -1 }).limit(200).lean()).filter((s: A) => covers(actor, "payable.view", s) || covers(actor, "payment.release", s));
  rows.sort((x, y) => Number(y.st === "submitted") - Number(x.st === "submitted"));
  return { items: rows.map((s) => ({ ...view(s), canDecide: decide && covers(actor, "payment.release", s) && String(s.by) !== String(u._id) })), waiting: rows.filter((s) => s.st === "submitted").length };
}

/** One submission with its people (Finance sees net pay and totals; HR who submitted sees the same). */
export async function getSub(u: SessionUser, id: string) {
  const actor = await loadActor(u);
  const sub: A = await PaySub.findOne({ _id: /^[0-9a-f]{24}$/.test(id) ? id : null, cid: u.cid }).lean();
  const a = await payAccessFor(u, actor);
  const hrSide = !!sub && (a.all || sub.uids.every((x: A) => a.has(x)));
  if (!sub || !(covers(actor, "payable.view", sub) || covers(actor, "payment.release", sub) || hrSide)) throw new HttpError(404, "Not found");
  const slips: A[] = await Payslip.find({ _id: { $in: sub.slips } }).populate("uid", "name eid").lean();
  const rows = slips.map((s) => ({ _id: s._id, name: s.uid?.name, eid: s.uid?.eid, period: s.ps ? `${s.ps.slice(8)}-${s.pe.slice(8)}` : "", gross: s.gross, ded: (s.gross || 0) - (s.net || 0), net: s.net, paid: !!s.paid }))
    .sort((x, y) => String(x.eid).localeCompare(String(y.eid), undefined, { numeric: true }));
  const decide = can(actor, "payment.release") && covers(actor, "payment.release", sub) && String(sub.by) !== String(u._id);
  return { sub: view(sub), rows, changed: changedSince(sub, slips), canDecide: decide, canWithdraw: sub.st === "submitted" && (String(sub.by) === String(u._id) || hasCompanyWide(actor, "payroll.run")) };
}

/** Finance's decision. Confirm publishes the payslips (ledger rows follow); return (or reopen) needs a reason. */
export async function decideSub(u: SessionUser, id: string, d: { ok: boolean; why?: string }) {
  const actor = await loadActor(u);
  const sub: A = await subFor(u, id);
  if (!can(actor, "payment.release") || !covers(actor, "payment.release", sub)) throw new HttpError(403, "You can't decide on this branch's payroll");
  if (String(sub.by) === String(u._id)) throw new HttpError(403, "You submitted this payroll, so someone else in Finance must decide on it");
  const why = d.why?.trim();
  const co: A = await Company.findById(u.cid).lean();
  if (isLocked(co, sub.m)) throw new HttpError(423, `${sub.m} is locked`);
  const slips: A[] = await Payslip.find({ _id: { $in: sub.slips } }).lean();

  if (d.ok) {
    if (sub.st !== "submitted") throw new HttpError(409, `It is ${SUB_LABEL[sub.st]?.toLowerCase() ?? sub.st}`);
    if (slips.length !== sub.slips.length || slips.some((s) => s.finSt !== "submitted" || String(s.finRef) !== String(sub._id) || s.pub))
      throw new HttpError(409, "These payslips changed after they were submitted. Return it to HR to submit again.");
    const diff = changedSince(sub, slips);
    if (diff) throw new HttpError(409, `The totals no longer match what was submitted (${diff}). Return it to HR.`);
    const r = await PaySub.updateOne({ _id: sub._id, st: "submitted" }, { $set: { st: "confirmed", dby: u._id, dbn: u.name, dat: new Date(), why } });
    if (!r.modifiedCount) throw new HttpError(409, "It was withdrawn or decided meanwhile. Reload.");
    await Payslip.updateMany({ _id: { $in: sub.slips } }, { $set: { pub: true, finSt: "confirmed" }, $inc: { __v: 1 } });
    await syncSlips(u.cid, { ids: sub.slips }, u); // published = owed in the payables ledger
    await audit(u, "confirm", "payroll", sub._id, `${sub.m} ${sub.unit}: confirmed by Finance, ${sub.n} payslips published, net Rs ${sub.totals.net}`);
    await tellPublished(u.cid, sub);
    await tellHr(u.cid, sub, "confirmed", u.name, why);
    return { st: "confirmed" };
  }

  if (!why) throw new HttpError(400, "Give HR a reason");
  if (sub.st === "submitted") {
    const r = await PaySub.updateOne({ _id: sub._id, st: "submitted" }, { $set: { st: "returned", dby: u._id, dbn: u.name, dat: new Date(), why } });
    if (!r.modifiedCount) throw new HttpError(409, "It was withdrawn or decided meanwhile. Reload.");
  } else if (sub.st === "confirmed") { // reopen: only while nothing has moved toward the bank
    if (slips.some((s) => s.paid)) throw new HttpError(409, "Some of these salaries are already paid: it can't be reopened. Correct it in next month's payroll.");
    await assertSlipsFree(sub.slips); // none inside a payment batch
    const r = await PaySub.updateOne({ _id: sub._id, st: "confirmed" }, { $set: { st: "returned", dby: u._id, dbn: u.name, dat: new Date(), why } });
    if (!r.modifiedCount) throw new HttpError(409, "It changed meanwhile. Reload.");
    await Payslip.updateMany({ _id: { $in: sub.slips } }, { $set: { pub: false }, $inc: { __v: 1 } });
    await syncSlips(u.cid, { ids: sub.slips }, u); // unpublished: the ledger rows are cancelled
  } else throw new HttpError(409, `It is ${SUB_LABEL[sub.st]?.toLowerCase() ?? sub.st}`);
  await Payslip.updateMany({ finRef: sub._id }, { $unset: { finSt: 1, finRef: 1 }, $inc: { __v: 1 } });
  await audit(u, "return", "payroll", sub._id, `${sub.m} ${sub.unit}: returned to HR. ${why}`);
  await tellHr(u.cid, sub, "returned", u.name, why);
  return { st: "returned" };
}

/** After salaries are paid (bank result or by hand): submissions whose every salary is paid become settled. */
export async function settleSubs(cid: unknown, slipIds: unknown[]) {
  if (!slipIds.length) return;
  const subs: A[] = await PaySub.find({ cid, st: "confirmed", slips: { $in: slipIds } }).lean();
  for (const sub of subs) {
    const open = await Payslip.countDocuments({ _id: { $in: sub.slips }, paid: { $ne: true } });
    if (open) continue;
    const r = await PaySub.updateOne({ _id: sub._id, st: "confirmed" }, { $set: { st: "settled", setAt: new Date() } });
    if (!r.modifiedCount) continue;
    await Payslip.updateMany({ finRef: sub._id }, { $unset: { finSt: 1 } }); // paid: no longer "with Finance"
    await tellHr(cid, sub, "settled");
  }
}

// ---------------- helpers ----------------

async function subFor(u: SessionUser, id: string) {
  const sub = await PaySub.findOne({ _id: /^[0-9a-f]{24}$/.test(id) ? id : null, cid: u.cid }).lean();
  if (!sub) throw new HttpError(404, "Not found");
  return sub;
}

/** "" when the payslips still add up to what was submitted, else a short description. */
function changedSince(sub: A, slips: A[]) {
  const now = totalsOf(slips);
  const keys = ["gross", "net", "ctc"] as const;
  const bad = keys.filter((k) => Math.round(now[k]) !== Math.round(sub.totals?.[k] ?? 0));
  return bad.length ? bad.map((k) => `${k} Rs ${sub.totals?.[k] ?? 0} -> Rs ${now[k]}`).join(", ") : "";
}

const view = (s: A) => ({
  _id: String(s._id), m: s.m, unit: s.unit, branchId: s.branchId ? String(s.branchId) : null, st: s.st, label: SUB_LABEL[s.st] ?? s.st, n: s.n, totals: s.totals, warn: s.warn ?? 0,
  note: s.note, by: String(s.by), bn: s.bn, at: s.at, dbn: s.dbn, dat: s.dat, why: s.why, setAt: s.setAt,
});

const inr = (n: number) => `Rs ${Math.round(n || 0).toLocaleString("en-IN")}`;
const rowsOf = (sub: A): [string, string][] => [["Month", monthName(sub.m)], ["Branch", sub.unit], ["People", String(sub.n)], ["Gross pay", inr(sub.totals.gross)],
  ["Deductions", inr(sub.totals.ded)], ["Net pay to employees", inr(sub.totals.net)], ["Employer contributions", inr(sub.totals.er)]];

/** Email the people in Finance who can decide on this branch: totals and a link, no attachment. */
async function tellFinance(u: SessionUser, sub: A) {
  const cands: A[] = await User.find({ cid: u.cid, active: true, exited: { $ne: true }, _id: { $ne: u._id } }).select("cid role name email bscope fin branchId deptId teamId branch dept mscope").lean();
  const to: string[] = [];
  for (const c of cands) {
    const actor = await loadActor(c);
    if (can(actor, "payment.release") && covers(actor, "payment.release", sub) && !hasCompanyWide(actor, "role.manage")) to.push(c.email);
  }
  // nobody in Finance covers it: fall back to company-wide approvers (HR admins), never to nobody
  if (!to.length) for (const c of cands) { const actor = await loadActor(c); if (covers(actor, "payment.release", sub)) to.push(c.email); }
  if (!to.length) return;
  await sendBatch(u.cid, to.map((e) => ({
    to: e, subject: `Payroll for ${monthName(sub.m)} (${sub.unit}) is waiting for you`,
    html: layout("Payroll submitted to Finance", `${sub.bn} sent the ${monthName(sub.m)} payroll for ${sub.unit}. Check it and confirm, or return it with a reason.${sub.warn ? ` The pre-payroll check had ${sub.warn} warning(s).` : ""}${sub.note ? ` Note: ${sub.note}` : ""}`,
      rowsOf(sub), { label: "Review payroll", path: `/payroll-review?id=${sub._id}` }),
  })));
}

/** Tell the person who submitted (and company HR if someone else) what Finance decided, or that it is paid. */
async function tellHr(cid: unknown, sub: A, what: "confirmed" | "returned" | "settled", by?: string, why?: string) {
  const who: A = await User.findById(sub.by).select("email name").lean();
  if (!who?.email) return;
  const head = { confirmed: "Finance confirmed your payroll", returned: "Finance returned your payroll", settled: "Your payroll has been paid" }[what];
  const text = {
    confirmed: `${by} confirmed the ${monthName(sub.m)} payroll for ${sub.unit}. The payslips are published and the salaries are in the payment queue.`,
    returned: `${by} returned the ${monthName(sub.m)} payroll for ${sub.unit}. Reason: ${why}. Fix it and submit it again.`,
    settled: `Every salary in the ${monthName(sub.m)} payroll for ${sub.unit} has been paid.`,
  }[what];
  await sendMail(who.email, `${head}: ${monthName(sub.m)} (${sub.unit})`, layout(head, text, rowsOf(sub), { label: "Open payroll", path: `/hr/payroll?m=${sub.m}` }), { cid });
}

/** The usual "your payslip is ready" email, now that Finance has confirmed. */
async function tellPublished(cid: unknown, sub: A) {
  void pushTo(sub.uids ?? [], { title: "Your payslip is ready", body: `Your payslip for ${monthName(sub.m)} has been published.`, link: "/me/payslips" });
  if (!(await mailOn(cid, "published"))) return;
  const users: A[] = await User.find({ _id: { $in: sub.uids } }).select("email name").lean();
  await sendBatch(cid, users.map((e) => ({
    to: e.email, subject: `Your payslip for ${monthName(sub.m)} is ready`,
    html: layout("Your payslip is ready", `Hello ${e.name}, your payslip for ${monthName(sub.m)} has been published.`, undefined, { label: "View payslip", path: "/me/payslips" }),
  })));
}

