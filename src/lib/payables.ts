import mongoose, { Types } from "mongoose";
import { BankTemplate, Batch, Company, Payable, Payslip, Req, User } from "./models";
import { fillRows, matchResults, readTable, writeFile, type Column, type Line } from "./bankfile";
import { SignJWT, jwtVerify } from "jose";
import { HttpError } from "./api";
import { audit } from "./audit";
import { requireMfa, type SessionUser } from "./auth";
import { PAYABLE_TYPES, TYPE_LABEL, payAmount, payDetail } from "./consts";
import { dec } from "./crypto";
import { addMonths, isDate, todayIST } from "./dates";
import { layout, sendBatch, sendMail } from "./mail";
import { loadActor, reachFilter, roleHolders, targetOf } from "./org";
import { can, type Actor, type Perm } from "./permissions";
import { splitByPerson } from "./separation";
import { dueDateFor } from "./payouts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
type Who = { _id: unknown; name: string };

/**
 * The payables ledger. One row per thing the company owes someone:
 *   an approved expense claim, reimbursement or loan (from the approval engine), or a published payslip (salary).
 * Life of a row:  approved -> batched -> released -> paid
 *                 approved <-> held (with a reason)      released -> failed -> approved again (keeps the reason)
 *                 approved -> cancelled (only salary, when its payslip is unpublished)
 * Only "approved" rows can join a batch, and only inside a transaction, so nothing is ever paid twice.
 * The ledger is the record of payment: a Req becomes "paid" and Payslip.paid becomes true when its payable is paid.
 */
export const STATUSES = ["approved", "held", "batched", "released", "paid", "cancelled"] as const;
export const MODES = ["NEFT", "IMPS", "RTGS", "UPI", "cheque"] as const;
const SOURCE: Record<string, string> = { exp: "expense", reimb: "reimbursement", loan: "loan" };
export const SOURCE_LABEL: Record<string, string> = { expense: "Expense claim", reimbursement: "Reimbursement", loan: "Loan / advance", salary: "Salary" };

const entry = (st: string, by?: Who | null, note?: string) => ({ st, by: by?._id, bn: by?.name ?? "System", at: new Date(), note });
const monthLabel = (m: string) => new Date(m + "-01T00:00:00Z").toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const isDup = (e: unknown) => (e as { code?: number }).code === 11000;

// ---------------- creating rows ----------------

/** Ledger row for an approved (or already paid) claim or loan. Safe to call any number of times. */
export async function payableForReq(r: A, by?: Who | null) {
  if (!PAYABLE_TYPES.includes(r.ty) || !["approved", "paid"].includes(r.st)) return;
  const amount = payAmount(r);
  if (!(amount > 0)) return;
  const legacy = r.st === "paid" || !!r.pay?.batch; // settled or batched before the ledger existed
  const status = r.st === "paid" ? "paid" : r.pay?.batch ? "batched" : "approved";
  const approvedOn = todayIST();
  const due = await dueDateFor(r.cid, r.uid, SOURCE[r.ty], approvedOn); // next payout of this person's schedule, after its cut-off
  const doc = {
    cid: r.cid, uid: r.uid, source: SOURCE[r.ty], sourceId: r._id, amount, label: payDetail(r),
    approvedOn, dueDate: due.dueDate, payGroupId: due.payGroupId, status, createdBy: by?._id,
    ...(r.pay?.batch ? { batchId: r.pay.batch } : {}),
    ...(r.st === "paid" ? { utr: r.pay?.ref, paidOn: r.pay?.on } : {}),
    hist: [entry(status, by, legacy ? "Added from records made before the ledger" : `${TYPE_LABEL[r.ty]} approved`)],
  };
  try { await Payable.updateOne({ source: doc.source, sourceId: r._id }, { $setOnInsert: doc }, { upsert: true }); }
  catch (e) { if (!isDup(e)) throw e; } // two callers at once: the other one made it
}

/** On-hold ledger rows for approved claims and published, unpaid payslips that have no row yet (after a restore). Not saved here. */
export async function heldRows(cid: unknown, why: string, by: Who, session: mongoose.ClientSession) {
  const have = new Set((await Payable.find({ cid }).select("source sourceId").session(session).lean()).map((p: A) => `${p.source}:${p.sourceId}`));
  const reqs: A[] = await Req.find({ cid, ty: { $in: PAYABLE_TYPES }, st: "approved" }).session(session).lean();
  const slips: A[] = await Payslip.find({ cid, pub: true, paid: { $ne: true }, net: { $gt: 0 } }).select("uid m net payDate").session(session).lean();
  const today = todayIST(), at = new Date();
  return [
    ...reqs.map((r) => ({ uid: r.uid, source: SOURCE[r.ty], sourceId: r._id, amount: payAmount(r), label: payDetail(r), dueDate: today })),
    ...slips.map((s) => ({ uid: s.uid, source: "salary", sourceId: s._id, amount: s.net, month: s.m, label: `Salary ${monthLabel(s.m)}`, dueDate: s.payDate })),
  ].filter((p) => p.amount > 0 && !have.has(`${p.source}:${p.sourceId}`))
    .map((p) => ({ ...p, cid, status: "held", holdReason: why, approvedOn: today, createdBy: by._id, hist: [entry("held", by, why)], createdAt: at, updatedAt: at, __v: 0 }));
}

/** Called by the approval engine when a request reaches its final approval. Never fails the approval itself. */
export async function onApproved(r: A, by: Who) {
  try { await payableForReq(r, by); } catch (e) { console.error("[payables] could not add approved request", String(r._id), (e as Error).message); }
}

/**
 * Keep salary rows in step with payslips. A published payslip with a net amount is owed; an unpublished one is not.
 * Rows already in a batch are never touched here: the payroll screens refuse to change those payslips.
 */
export async function syncSlips(cid: unknown, f: { m?: string; ids?: unknown[] }, by?: Who | null) {
  const q: A = { cid };
  if (f.m) q.m = f.m;
  if (f.ids) q._id = { $in: f.ids };
  const slips: A[] = await Payslip.find(q).select("uid cid m net pub paid payDate").lean();
  if (!slips.length) return;
  const rows = new Map((await Payable.find({ source: "salary", sourceId: { $in: slips.map((s) => s._id) } }).lean()).map((p: A) => [String(p.sourceId), p]));
  for (const s of slips) {
    const p: A = rows.get(String(s._id));
    const owed = !!s.pub && s.net > 0;
    if (!p) {
      if (!owed) continue;
      const status = s.paid ? "paid" : "approved";
      const grp = await dueDateFor(s.cid, s.uid, "salary", todayIST()); // salary is due on its payslip date; the schedule groups it
      try {
        await Payable.create({
          cid: s.cid, uid: s.uid, source: "salary", sourceId: s._id, amount: s.net, month: s.m, label: `Salary ${monthLabel(s.m)}`,
          dueDate: s.payDate, approvedOn: todayIST(), payGroupId: grp.payGroupId, status, createdBy: by?._id, ...(s.paid ? { paidOn: s.payDate } : {}),
          hist: [entry(status, by, s.paid ? "Payslip published, already marked credited" : "Payslip published")],
        });
      } catch (e) { if (!isDup(e)) throw e; }
      continue;
    }
    const move = (to: string, set: A, note: string) =>
      Payable.updateOne({ _id: p._id, status: p.status }, { $set: { status: to, ...set }, $push: { hist: entry(to, by, note) }, $inc: { __v: 1 } });
    if (p.status === "batched" || p.status === "released") continue;
    if (p.status === "paid") {
      if (s.paid) continue;
      if (p.batchId) await Payslip.updateOne({ _id: s._id }, { $set: { paid: true } }); // paid through a batch: the ledger wins
      else await move("approved", { paidOn: null }, "Unmarked as credited in payroll");
      continue;
    }
    if (p.status === "cancelled") { if (owed) await move("approved", { amount: s.net, dueDate: s.payDate }, "Payslip published again"); continue; }
    // approved or held
    if (!owed) await move("cancelled", {}, s.pub ? "Net pay is zero" : "Payslip unpublished");
    else if (s.paid) await move("paid", { amount: s.net, paidOn: s.payDate }, "Marked credited in payroll (outside a batch)");
    else if (p.amount !== s.net || p.dueDate !== s.payDate) await Payable.updateOne({ _id: p._id, status: p.status }, { $set: { amount: s.net, dueDate: s.payDate } });
  }
}

/** Payroll screens call this before changing payslips: a salary that is in a payment batch is frozen until the batch is done. */
export async function assertSlipsFree(ids: unknown[]) {
  if (!ids.length) return;
  const busy: A = await Payable.findOne({ source: "salary", sourceId: { $in: ids }, status: { $in: ["batched", "released"] } }).select("label batchId").lean();
  if (!busy) return;
  const b: A = await Batch.findById(busy.batchId).select("no").lean();
  throw new HttpError(409, `${busy.label} is in payment batch #${b?.no ?? "?"}. Finish or cancel that batch before changing this payslip.`);
}

const synced = new Map<string, number>();
/** Bring rows for everything approved or published into the ledger (first visit after an upgrade, and as a safety net). */
export async function syncCompany(cid: unknown, force = false) {
  const key = String(cid);
  if (!force && (synced.get(key) ?? 0) > Date.now() - 60e3) return;
  synced.set(key, Date.now());
  const reqs: A[] = await Req.find({ cid, ty: { $in: PAYABLE_TYPES }, st: { $in: ["approved", "paid"] } }).select("cid uid ty st d pay").lean();
  const have = new Set((await Payable.find({ cid, source: { $ne: "salary" } }).select("sourceId").lean()).map((p: A) => String(p.sourceId)));
  for (const r of reqs) if (!have.has(String(r._id))) await payableForReq(r, null);
  const slipIds = (await Payslip.find({ cid, pub: true }).select("_id").lean()).map((s: A) => s._id);
  const haveSlip = new Set((await Payable.find({ cid, source: "salary" }).select("sourceId").lean()).map((p: A) => String(p.sourceId)));
  const missing = slipIds.filter((id: A) => !haveSlip.has(String(id)));
  if (missing.length) await syncSlips(cid, { ids: missing }, null);
}

// ---------------- who may do what ----------------

type Gate = { actor: Actor; ok: (emp: A) => boolean };
async function gate(u: SessionUser, perm: Perm): Promise<Gate> {
  const actor = await loadActor(u);
  return { actor, ok: (emp: A) => !!emp && can(actor, perm, targetOf(emp)) };
}

/** What this person may do on the Payments screen. */
export async function payRights(u: SessionUser) {
  const actor = await loadActor(u);
  const any = (p: Perm) => actor.grants.some((g) => g.perms.includes(p));
  return { view: any("payable.view"), prepare: any("payment.prepare"), release: any("payment.release") };
}

/** Ledger rows of people in this person's reach (payable.view), newest first, with names for display. */
export async function listPayables(u: SessionUser, f: { status?: string; source?: string; batch?: string }) {
  const g = await gate(u, "payable.view");
  if (!g.actor.grants.some((x) => x.perms.includes("payable.view"))) throw new HttpError(403, "Not allowed");
  await syncCompany(u.cid);
  const reach = reachFilter(g.actor, "payable.view");
  const q: A = { cid: u.cid };
  if (Object.keys(reach).length) q.uid = { $in: (await User.find({ cid: u.cid, ...reach }).select("_id").lean()).map((x: A) => x._id) };
  if (f.status && (STATUSES as readonly string[]).includes(f.status)) q.status = f.status;
  else if (f.status === "open") q.status = { $in: ["approved", "held", "batched", "released"] };
  if (f.source && SOURCE_LABEL[f.source]) q.source = f.source;
  if (f.batch && Types.ObjectId.isValid(f.batch)) q.batchId = new Types.ObjectId(f.batch);
  const rows: A[] = await Payable.find(q).sort({ status: 1, dueDate: 1, createdAt: 1 }).limit(1000).lean();
  const emps = new Map((await User.find({ _id: { $in: [...new Set(rows.map((r) => String(r.uid)))] } }).select("name eid bank ifsc acc").lean()).map((e: A) => [String(e._id), e]));
  const items = rows.map((r) => {
    const e: A = emps.get(String(r.uid)) ?? {};
    return {
      id: String(r._id), source: r.source, kind: SOURCE_LABEL[r.source] ?? r.source, label: r.label, amount: r.amount, status: r.status,
      dueDate: r.dueDate, month: r.month, mode: r.mode, batchId: r.batchId ? String(r.batchId) : null, lineRef: r.lineRef, utr: r.utr, paidOn: r.paidOn,
      failReason: r.failReason, holdReason: r.holdReason, who: e.name, eid: e.eid, hasBank: !!(e.acc && e.ifsc), own: String(r.uid) === String(u._id),
      hist: (r.hist ?? []).slice(-6),
    };
  });
  const totals: Record<string, { n: number; amt: number }> = {};
  for (const r of items) { const t = (totals[r.status] ??= { n: 0, amt: 0 }); t.n++; t.amt += r.amount; }
  const people = splitByPerson(items.map((r, i) => ({ ...r, uid: String(rows[i].uid) })));
  return { items, totals, people };
}

/**
 * Batches this person may see: all of them with company-wide payable.view; otherwise only batches whose every
 * payment belongs to someone in their reach (a branch-only finance user never sees another branch's batch totals).
 */
export async function visibleBatches(u: SessionUser, limit = 40) {
  const actor = await loadActor(u);
  if (!actor.grants.some((x) => x.perms.includes("payable.view"))) throw new HttpError(403, "Not allowed");
  const select = "no items total by bn st ref on at pbn pat ledger mode source rbn rat why paidN failN paidTotal tpl unmatched appr";
  const reach = reachFilter(actor, "payable.view");
  if (!Object.keys(reach).length) return Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(limit).select(select).lean();
  const mine = new Set((await User.find({ cid: u.cid, ...reach }).select("_id").lean()).map((x: A) => String(x._id)));
  // Decide from the batch's own item list, which never changes. (A payment's batchId is cleared when it fails or the
  // batch is cancelled, so it can't be used here.) Ledger batches list payables; older batches list requests.
  const batches: A[] = await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(500).select(select).lean();
  const ledgerIds = batches.filter((b) => b.ledger).flatMap((b) => b.items);
  const reqIds = batches.filter((b) => !b.ledger).flatMap((b) => b.items);
  const [pays, reqs] = await Promise.all([
    Payable.find({ cid: u.cid, _id: { $in: ledgerIds } }).select("uid").lean(),
    Req.find({ cid: u.cid, _id: { $in: reqIds } }).select("uid").lean(),
  ]);
  const owner = new Map<string, string>([...pays, ...reqs].map((x: A) => [String(x._id), String(x.uid)]));
  const visible = batches.filter((b) => b.items.length > 0 && b.items.every((id: A) => mine.has(owner.get(String(id)) ?? "")));
  return visible.slice(0, limit);
}

/** An employee's own payments: salary and claims kept apart, paid and pending kept apart. No bank details. */
export async function myPayables(u: SessionUser) {
  const rows: A[] = await Payable.find({ cid: u.cid, uid: u._id, status: { $ne: "cancelled" } }).sort({ createdAt: -1 }).limit(200).lean();
  const [me] = splitByPerson(rows.map((r) => ({ uid: String(r.uid), source: r.source, status: r.status, amount: r.amount })));
  return {
    split: me ?? { salary: { pending: 0, paid: 0 }, claims: { pending: 0, paid: 0 } },
    recent: rows.slice(0, 12).map((r) => ({
      id: String(r._id), source: r.source, kind: SOURCE_LABEL[r.source] ?? r.source, label: r.label, amount: r.amount,
      status: r.status === "paid" ? "paid" : r.status === "held" ? "held" : "pending", paidOn: r.paidOn, dueDate: r.dueDate, utr: r.status === "paid" ? r.utr : undefined,
    })),
  };
}

// ---------------- batches ----------------

async function inTxn<T>(fn: (s: mongoose.ClientSession) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const session = await mongoose.startSession();
    try {
      let out: T | undefined;
      await session.withTransaction(async () => { out = await fn(session); });
      return out as T;
    } catch (e) {
      if (isDup(e) && attempt < 3) continue; // another batch took this number: take the next
      throw e;
    } finally {
      await session.endSession();
    }
  }
}

async function financeRecipients(cid: unknown) {
  const co: A = await Company.findById(cid).select("mail name").lean();
  const fin = (await roleHolders(cid, "finance")).map((h) => h.email);
  return { co, to: [...new Set([...(co?.mail?.financeEmail || "").split(",").map((s: string) => s.trim()).filter(Boolean), ...fin])] as string[] };
}

/**
 * Maker step: approved rows -> one batch. Two people batching the same rows at once: exactly one succeeds.
 * Nobody can batch their own payment. The finance email carries totals and a link, never bank details.
 */
export async function prepareBatch(u: SessionUser, ids: string[], mode: string, note = "") {
  const g = await gate(u, "payment.prepare");
  ids = [...new Set(ids)];
  const pre: A[] = await Payable.find({ _id: { $in: ids }, cid: u.cid }).select("uid status").lean();
  if (pre.length !== ids.length) throw new HttpError(404, "Some payments were not found. Reload the list.");
  if (pre.some((p) => String(p.uid) === String(u._id))) throw new HttpError(403, "You can't put your own payment in a batch. Ask someone else in finance.");
  const emps = new Map((await User.find({ _id: { $in: pre.map((p) => p.uid) } }).select("mgr branchId deptId teamId branch dept").lean()).map((e: A) => [String(e._id), e]));
  if (pre.some((p) => !g.ok(emps.get(String(p.uid))))) throw new HttpError(403, "Some of these payments are outside what you can prepare.");

  const b: A = await inTxn(async (session) => {
    const rows: A[] = await Payable.find({ _id: { $in: ids }, cid: u.cid, status: "approved" }).session(session).lean();
    if (rows.length !== ids.length) throw new HttpError(409, "Some payments are on hold, already in a batch or already paid. Reload the list.");
    const last: A = await Batch.findOne({ cid: u.cid }).sort({ no: -1 }).select("no").session(session).lean();
    const no = (last?.no ?? 0) + 1;
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const sources = [...new Set(rows.map((r) => r.source))];
    const [batch] = await Batch.create([{ cid: u.cid, no, items: rows.map((r) => r._id), total, by: u._id, bn: u.name, st: "prepared", ledger: true, mode, source: sources.join(","), why: note || undefined }], { session });
    const res = await Payable.bulkWrite(rows.map((r, i) => ({
      updateOne: {
        filter: { _id: r._id, status: "approved" },
        update: { $set: { status: "batched", batchId: batch._id, mode, lineRef: `B${no}-${String(i + 1).padStart(3, "0")}` }, $unset: { failReason: 1 }, $push: { hist: entry("batched", u, `Batch #${no}`) }, $inc: { __v: 1 } },
      },
    })), { session });
    if (res.modifiedCount !== rows.length) throw new HttpError(409, "Some payments were just put in another batch. Reload the list.");
    return batch;
  });

  const { co, to } = await financeRecipients(u.cid);
  let emailed = false;
  if (to.length) {
    emailed = await sendMail(to, `Payment batch #${b.no} prepared: ${b.items.length} payment(s), Rs ${b.total}`,
      layout(`Payment batch #${b.no}`, `${u.name} prepared a ${mode} batch. Someone else with release rights must review and release it in the portal. The bank file can be downloaded there; it is not attached here.`,
        [["Payments", String(b.items.length)], ["Total", `Rs ${b.total}`], ["Mode", mode], ["Prepared", todayIST()]], { label: "Open payments", path: "/payments" }),
      { cid: u.cid, cc: co?.mail?.cc });
  }
  await audit(u, "batch", "payment", b._id, `Batch #${b.no} prepared: ${b.items.length} payments, Rs ${b.total}, ${mode}`);
  return { id: String(b._id), no: b.no, total: b.total, n: b.items.length, emailed, recipients: to.length };
}

/** Every payment in the batch must be within this person's reach for `perm`, and none may be their own. */
async function assertBatchReach(u: SessionUser, g: Gate, b: A, what: string) {
  const rows: A[] = await Payable.find({ batchId: b._id }).select("uid").lean();
  if (rows.some((r) => String(r.uid) === String(u._id))) throw new HttpError(403, `You can't ${what} a batch that contains your own payment.`);
  const emps = await User.find({ _id: { $in: rows.map((r) => r.uid) } }).select("mgr branchId deptId teamId branch dept").lean();
  if (emps.length !== new Set(rows.map((r) => String(r.uid))).size || emps.some((e: A) => !g.ok(e))) throw new HttpError(403, "Not allowed");
}

async function batchFor(u: SessionUser, id: string) {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Batch not found");
  const b: A = await Batch.findOne({ _id: id, cid: u.cid }).lean();
  if (!b) throw new HttpError(404, "Batch not found");
  return b;
}

/** Checker step: a different person, with payment.release and a two-step-login session, releases the batch to the bank. */
export async function releaseBatch(u: SessionUser, id: string) {
  const g = await gate(u, "payment.release");
  const b = await batchFor(u, id);
  if (!b.ledger) throw new HttpError(400, "This batch was made before the ledger. Mark it paid instead.");
  if (b.st !== "prepared") throw new HttpError(400, `This batch is already ${b.st}.`);
  if (String(b.by) === String(u._id)) throw new HttpError(403, "You prepared this batch, so someone else must release it (maker-checker).");
  await assertBatchReach(u, g, b, "release");
  requireMfa(u);
  // above the company's limit a batch needs two different releasers (neither of them the preparer)
  const co: A = await Company.findById(u.cid).select("dualAbove").lean();
  const needTwo = (co?.dualAbove ?? 0) > 0 && b.total > co.dualAbove;
  if (needTwo && !(b.appr ?? []).length) {
    const ok = await Batch.updateOne({ _id: b._id, st: "prepared", "appr.0": { $exists: false } }, { $push: { appr: { by: u._id, bn: u.name, at: new Date() } }, $inc: { __v: 1 } });
    if (!ok.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
    await audit(u, "approve", "payment", b._id, `Batch #${b.no}: first of two release approvals (Rs ${b.total} is above Rs ${co.dualAbove})`);
    return { released: false, approvals: 1, needed: 2 };
  }
  if (needTwo && b.appr.some((x: A) => String(x.by) === String(u._id))) throw new HttpError(403, `You already approved this batch. Batches above Rs ${co.dualAbove} need a second, different person to release them.`);
  await inTxn(async (session) => {
    const ok = await Batch.updateOne({ _id: b._id, st: "prepared" }, { $set: { st: "released", rby: u._id, rbn: u.name, rat: new Date() }, $inc: { __v: 1 } }, { session });
    if (!ok.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
    const res = await Payable.updateMany({ batchId: b._id, status: "batched" }, { $set: { status: "released", releasedBy: u._id }, $push: { hist: entry("released", u, `Batch #${b.no}`) }, $inc: { __v: 1 } }, { session });
    if (res.modifiedCount !== b.items.length) throw new HttpError(409, "Some payments in this batch changed meanwhile. Reload the list.");
  });
  await audit(u, "release", "payment", b._id, `Batch #${b.no} released (prepared by ${b.bn}${needTwo ? `, first approved by ${b.appr[0].bn}` : ""}), Rs ${b.total}`);
  return { released: true };
}

/** Undo a prepared batch (before release): every row goes back to "approved". */
export async function cancelBatch(u: SessionUser, id: string, reason: string) {
  const g = await gate(u, "payment.prepare");
  const b = await batchFor(u, id);
  if (!b.ledger || b.st !== "prepared") throw new HttpError(400, "Only a prepared batch that has not been released can be cancelled.");
  await assertBatchReach(u, g, b, "cancel");
  await inTxn(async (session) => {
    const ok = await Batch.updateOne({ _id: b._id, st: "prepared" }, { $set: { st: "cancelled", why: reason }, $inc: { __v: 1 } }, { session });
    if (!ok.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
    await Payable.updateMany({ batchId: b._id, status: "batched" }, { $set: { status: "approved" }, $unset: { batchId: 1, lineRef: 1, mode: 1 }, $push: { hist: entry("approved", u, `Batch #${b.no} cancelled: ${reason}`) }, $inc: { __v: 1 } }, { session });
  });
  await audit(u, "cancel", "payment", b._id, `Batch #${b.no} cancelled: ${reason}`);
}

export type Outcome = { id: string; ok: boolean; utr?: string; date?: string; reason?: string };

/** Checks shared by every way of recording a bank result: rights, maker-checker, two-step login. */
async function settleGate(u: SessionUser, id: string) {
  const g = await gate(u, "payment.release");
  const b = await batchFor(u, id);
  if (!b.ledger) throw new HttpError(400, "This batch was made before the ledger.");
  if (b.st === "paid") throw new HttpError(400, "This batch is already settled");
  if (b.st !== "released") throw new HttpError(400, "Release the batch before recording the bank's result.");
  if (String(b.by) === String(u._id)) throw new HttpError(403, "You prepared this batch, so someone else must record the bank's result (maker-checker).");
  await assertBatchReach(u, g, b, "settle");
  requireMfa(u);
  return b;
}

/**
 * Apply the bank's outcome to some or all open lines of a released batch, in one transaction.
 * Paid lines get their UTR and date, and their source follows (request paid, payslip credited, loan EMIs start next month).
 * Failed lines go back to "approved" with the reason and leave the batch. The batch is "paid" once no line is open.
 */
async function applyOutcomes(u: SessionUser, b: A, outcomes: Outcome[], meta: { on: string; ref?: string; note: string; how: string }) {
  if (!outcomes.length) throw new HttpError(400, "Nothing to record: no line of this batch was matched.");
  let paidRows: A[] = [], done = false;
  const byId = new Map(outcomes.map((o) => [o.id, o]));
  const paidOn = (r: A) => byId.get(String(r._id))!.date ?? meta.on;
  const utr = (r: A) => byId.get(String(r._id))!.utr ?? meta.ref;
  await inTxn(async (session) => {
    const rows: A[] = await Payable.find({ _id: { $in: [...byId.keys()] }, batchId: b._id, status: "released" }).session(session).lean();
    if (rows.length !== byId.size) throw new HttpError(409, "Some of these lines are no longer open in this batch. Reload the list.");
    paidRows = rows.filter((r) => byId.get(String(r._id))!.ok);
    const ops: A[] = rows.map((r) => {
      const o = byId.get(String(r._id))!;
      return o.ok
        ? { updateOne: { filter: { _id: r._id, status: "released" }, update: { $set: { status: "paid", utr: utr(r), paidOn: paidOn(r) }, $unset: { failReason: 1 }, $push: { hist: entry("paid", u, `Batch #${b.no}${utr(r) ? `, ref ${utr(r)}` : ""} (${meta.how}). ${meta.note}`.trim()) }, $inc: { __v: 1 } } } }
        : { updateOne: { filter: { _id: r._id, status: "released" }, update: { $set: { status: "approved", failReason: o.reason ?? "Rejected by the bank" }, $unset: { batchId: 1, lineRef: 1 }, $push: { hist: entry("failed", u, `Batch #${b.no} (${meta.how}): ${o.reason ?? "Rejected by the bank"}`) }, $inc: { __v: 1 } } } };
    });
    const res = await Payable.bulkWrite(ops, { session });
    if (res.modifiedCount !== rows.length) throw new HttpError(409, "Some payments in this batch changed meanwhile. Reload the list.");
    for (const r of paidRows) { // the source records follow the ledger
      if (r.source === "salary") await Payslip.updateOne({ _id: r.sourceId }, { $set: { paid: true, payDate: paidOn(r) }, $inc: { __v: 1 } }, { session });
      else {
        const set: A = { st: "paid", pay: { ref: utr(r) ?? "", on: paidOn(r), batch: b._id } };
        if (r.source === "loan") set["d.start"] = addMonths(paidOn(r).slice(0, 7), 1); // EMIs start the month after payment
        await Req.updateOne({ _id: r.sourceId, st: "approved" }, { $set: set, $inc: { __v: 1 } }, { session });
      }
    }
    const open = await Payable.countDocuments({ batchId: b._id, status: "released" }).session(session);
    done = open === 0;
    const upd = await Batch.updateOne({ _id: b._id, st: "released" }, {
      $set: { ...(done ? { st: "paid" } : {}), ...(meta.ref ? { ref: meta.ref } : {}), on: meta.on, pby: u._id, pbn: u.name, pat: new Date(), why: meta.note },
      $inc: { paidN: paidRows.length, failN: rows.length - paidRows.length, paidTotal: paidRows.reduce((a, r) => a + r.amount, 0), __v: 1 },
    }, { session });
    if (!upd.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
  });

  const emps = await User.find({ _id: { $in: paidRows.map((r) => r.uid) } }).select("email name").lean();
  const people = new Map(emps.map((e: A) => [String(e._id), e]));
  await sendBatch(u.cid, paidRows.flatMap((r) => {
    const e: A = people.get(String(r.uid));
    return e ? [{ to: e.email, subject: "Your payment has been made", html: layout("Payment made", `Hello ${e.name}, Rs ${r.amount} for ${r.label} was paid on ${paidOn(r)}.`, [["Reference", utr(r) ?? ""]]) }] : [];
  }));
  const salaries = paidRows.filter((r) => r.source === "salary").map((r) => r.sourceId);
  if (salaries.length) { const { settleSubs } = await import("./finflow"); await settleSubs(u.cid, salaries); } // Phase 6: tell branch HR once all paid
  const failed = outcomes.length - paidRows.length;
  await audit(u, "paid", "payment", b._id, `Batch #${b.no} ${meta.how}: ${paidRows.length} paid, ${failed} failed${done ? ", batch settled" : ", lines still open"}. ${meta.note}`);
  return { paid: paidRows.length, failed, done };
}

/**
 * Record the bank's result by hand for every open line of a released batch: needs a reason, someone other than the
 * preparer and a two-step-login session. Failed lines go back to "approved" with their reason; every other line is paid.
 * (Uploading the bank's own result file, importResult, is the normal route.)
 */
export async function settleBatch(u: SessionUser, id: string, d: { ref: string; on?: string; reason: string; failed?: { id: string; reason: string }[] }) {
  const b = await settleGate(u, id);
  const on = isDate(d.on) ? d.on : todayIST();
  const failed = new Map((d.failed ?? []).map((f) => [f.id, f.reason]));
  const open: A[] = await Payable.find({ batchId: b._id, status: "released" }).select("_id").lean();
  const openIds = new Set(open.map((r) => String(r._id)));
  for (const fid of failed.keys()) if (!openIds.has(fid)) throw new HttpError(400, "A failed line is not an open line of this batch.");
  const outcomes: Outcome[] = [...openIds].map((x) => (failed.has(x) ? { id: x, ok: false, reason: failed.get(x) } : { id: x, ok: true }));
  return applyOutcomes(u, b, outcomes, { on, ref: d.ref, note: d.reason, how: "recorded by hand" });
}

/** Lines of a batch as the bank file and result matching see them (decrypted account numbers stay on the server). */
async function batchLines(b: A, status?: string): Promise<(Line & { uid: string })[]> {
  const rows: A[] = await Payable.find({ batchId: b._id, ...(status ? { status } : {}) }).sort({ lineRef: 1 }).lean();
  const emps = new Map((await User.find({ _id: { $in: rows.map((r) => r.uid) } }).select("name eid email bank acc ifsc").lean()).map((e: A) => [String(e._id), e]));
  return rows.map((r) => {
    const e: A = emps.get(String(r.uid)) ?? {};
    return { id: String(r._id), uid: String(r.uid), lineRef: r.lineRef, name: e.name, eid: e.eid, email: e.email, amount: r.amount, mode: r.mode, bank: e.bank, acc: dec(e.acc) ?? "", ifsc: e.ifsc, label: r.label, date: todayIST() };
  });
}

/**
 * Read the bank's result file for a released batch and match it (Phase 4d). dryRun shows what would happen;
 * otherwise matched lines are settled at once and unmatched rows are kept on the batch for a person to look at.
 */
export async function importResult(u: SessionUser, id: string, file: { buf: Buffer; name: string }, tplId: string, dryRun: boolean) {
  const b = await settleGate(u, id);
  const tpl: A = Types.ObjectId.isValid(tplId) ? await BankTemplate.findOne({ _id: tplId, cid: u.cid }).lean() : null;
  if (!tpl) throw new HttpError(400, "Choose the bank format that describes this result file.");
  if (!dryRun && !tpl.ok) throw new HttpError(409, `The bank format "${tpl.name}" was changed and is waiting for a second person's approval.`);
  if (!tpl.resp?.ref && !(tpl.resp?.acc && tpl.resp?.amount)) throw new HttpError(400, `Map the result-file columns for "${tpl.name}" first (line reference, or account and amount).`);
  let table;
  try { table = await readTable(file.buf, file.name); } catch (e) { throw new HttpError(400, (e as Error).message); }
  const lines = await batchLines(b, "released");
  let m;
  try { m = matchResults(tpl.resp, table.rows, lines); } catch (e) { throw new HttpError(400, (e as Error).message); }
  const info = new Map(lines.map((l) => [l.id, l]));
  const show = (o: { id: string }) => ({ who: info.get(o.id)?.name, lineRef: info.get(o.id)?.lineRef, amount: info.get(o.id)?.amount });
  const preview = {
    paid: m.outcomes.filter((o) => o.ok).map((o) => ({ ...o, ...show(o) })),
    failed: m.outcomes.filter((o) => !o.ok).map((o) => ({ ...o, ...show(o) })),
    unmatched: m.unmatched,
    notInFile: lines.filter((l) => !m.outcomes.some((o) => o.id === l.id)).map((l) => ({ id: l.id, who: l.name, lineRef: l.lineRef, amount: l.amount })),
  };
  if (dryRun) return { dryRun: true, ...preview };
  if (m.unmatched.length) await Batch.updateOne({ _id: b._id }, { $push: { unmatched: { $each: m.unmatched.map((x) => ({ ...x, at: new Date() })) } } });
  if (!m.outcomes.length) return { dryRun: false, ...preview, paid: [], failed: [], done: false, recorded: 0 };
  const res = await applyOutcomes(u, b, m.outcomes, { on: todayIST(), note: `Bank result file ${file.name.slice(0, 80)}`, how: "bank result file" });
  return { dryRun: false, ...preview, done: res.done, recorded: res.paid + res.failed };
}

/** Hold approved rows (they stay out of batches) or release the hold. */
export async function holdPayables(u: SessionUser, ids: string[], hold: boolean, reason: string) {
  const g = await gate(u, "payment.prepare");
  const rows: A[] = await Payable.find({ _id: { $in: ids }, cid: u.cid }).select("uid status").lean();
  if (rows.length !== new Set(ids).size) throw new HttpError(404, "Some payments were not found. Reload the list.");
  if (rows.some((p) => String(p.uid) === String(u._id))) throw new HttpError(403, "You can't hold or release your own payment. Ask someone else in finance.");
  const emps = new Map((await User.find({ _id: { $in: rows.map((p) => p.uid) } }).select("mgr branchId deptId teamId branch dept").lean()).map((e: A) => [String(e._id), e]));
  if (rows.some((p) => !g.ok(emps.get(String(p.uid))))) throw new HttpError(403, "Some of these payments are outside what you can manage.");
  const from = hold ? "approved" : "held", to = hold ? "held" : "approved";
  if (rows.some((p) => p.status !== from)) throw new HttpError(409, hold ? "Only payments waiting to be batched can be held." : "Only held payments can be released from hold.");
  const res = await Payable.updateMany({ _id: { $in: ids }, status: from },
    hold ? { $set: { status: to, holdReason: reason }, $push: { hist: entry(to, u, reason) }, $inc: { __v: 1 } } : { $set: { status: to }, $unset: { holdReason: 1 }, $push: { hist: entry(to, u, reason || "Hold removed") }, $inc: { __v: 1 } });
  await audit(u, hold ? "hold" : "unhold", "payment", ids[0], `${res.modifiedCount} payment(s) ${hold ? "held" : "taken off hold"}${reason ? `: ${reason}` : ""}`);
  return { n: res.modifiedCount };
}

/** Who may get a batch's bank file: prepare or release rights over everyone in it. */
async function assertFileRights(u: SessionUser, b: A) {
  const actor = await loadActor(u);
  const rows: A[] = await Payable.find({ _id: { $in: b.items } }).select("uid").lean();
  const emps = await User.find({ _id: { $in: rows.map((r) => r.uid) } }).select("mgr branchId deptId teamId branch dept").lean();
  const allowed = (e: A) => !!e && (can(actor, "payment.prepare", targetOf(e)) || can(actor, "payment.release", targetOf(e)));
  if (!emps.length || emps.length !== new Set(rows.map((r) => String(r.uid))).size || emps.some((e: A) => !allowed(e))) throw new HttpError(403, "Not allowed");
}

const fileKey = () => new TextEncoder().encode(`${process.env.JWT_SECRET}:bank-file`);
const LINK_MINUTES = 5;

/**
 * Step 1 of a download: a link that works for 5 minutes, only for this person, this batch and this format.
 * The bank file holds full account numbers, so it is never emailed and never cached.
 */
export async function bankFileLink(u: SessionUser, id: string, tplId?: string) {
  const b = await batchFor(u, id);
  if (!b.ledger) throw new HttpError(400, "This batch was made before the ledger.");
  if (b.st !== "released") throw new HttpError(409, b.st === "prepared" ? "Release the batch first: the bank file is made only from a released batch." : "This batch has no open payments to send to the bank.");
  await assertFileRights(u, b);
  requireMfa(u);
  if (tplId) {
    const t: A = Types.ObjectId.isValid(tplId) ? await BankTemplate.findOne({ _id: tplId, cid: u.cid }).select("ok name").lean() : null;
    if (!t) throw new HttpError(404, "Bank format not found");
    if (!t.ok) throw new HttpError(409, `The bank format "${t.name}" was changed and is waiting for a second person's approval.`);
  }
  const t = await new SignJWT({ p: "bankfile", b: String(b._id), t: tplId ?? "" }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime(`${LINK_MINUTES}m`).sign(fileKey());
  return { url: `/api/batches/${b._id}/file?t=${encodeURIComponent(t)}`, minutes: LINK_MINUTES };
}

/** Step 2: the file itself. The link must be unexpired and issued to this same signed-in person, who still needs the rights. */
export async function bankFile(u: SessionUser, id: string, token: string) {
  let claims: A;
  try { claims = (await jwtVerify(token, fileKey())).payload; } catch { throw new HttpError(410, "This download link has expired. Ask for a new one on the Payments screen."); }
  if (claims.p !== "bankfile" || claims.b !== id || claims.sub !== String(u._id)) throw new HttpError(403, "This download link is not for you or not for this batch.");
  const b = await batchFor(u, id);
  await assertFileRights(u, b);
  requireMfa(u);
  if (b.st !== "released") throw new HttpError(409, "The bank file is made only from a released batch.");
  const tpl: A = claims.t ? await BankTemplate.findOne({ _id: claims.t, cid: u.cid }).lean() : null;
  if (claims.t && !tpl?.ok) throw new HttpError(409, "This bank format was changed and is waiting for approval. Ask for a new link once it is approved.");
  const lines = await batchLines(b, "released"); // only lines still open: paid or failed ones never go to the bank again
  const columns: Column[] = tpl?.columns?.length ? tpl.columns : DEFAULT_COLUMNS;
  const file = await writeFile(tpl ?? { format: "xlsx" }, columns.map((c) => c.header), fillRows(columns, lines));
  await Batch.updateOne({ _id: b._id }, { $set: { tpl: tpl?._id } });
  await audit(u, "download", "payment", b._id, `Bank file for batch #${b.no}${tpl ? ` (${tpl.name})` : ""}`);
  return { ...file, name: `payment-batch-${b.no}${tpl ? `-${String(tpl.name).replace(/[^\w-]+/g, "_")}` : ""}.${file.ext}` };
}

/** Used when a company has not mapped its bank's format yet. */
export const DEFAULT_COLUMNS: Column[] = [
  { header: "Line ref", field: "lineRef" }, { header: "Name", field: "name" }, { header: "Emp ID", field: "eid" }, { header: "Details", field: "label" },
  { header: "Amount", field: "amount" }, { header: "Mode", field: "mode" }, { header: "Bank", field: "bank" }, { header: "Account number", field: "acc" }, { header: "IFSC", field: "ifsc" },
];
