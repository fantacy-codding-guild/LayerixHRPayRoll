import mongoose, { Types } from "mongoose";
import { Batch, Company, Payable, Payslip, Req, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import { requireMfa, type SessionUser } from "./auth";
import { PAYABLE_TYPES, TYPE_LABEL, payAmount, payDetail } from "./consts";
import { dec } from "./crypto";
import { addMonths, isDate, todayIST } from "./dates";
import { layout, sendBatch, sendMail } from "./mail";
import { loadActor, reachFilter, targetOf } from "./org";
import { can, type Actor, type Perm } from "./permissions";
import { splitByPerson } from "./separation";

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
  const doc = {
    cid: r.cid, uid: r.uid, source: SOURCE[r.ty], sourceId: r._id, amount, label: payDetail(r),
    dueDate: todayIST(), status, createdBy: by?._id,
    ...(r.pay?.batch ? { batchId: r.pay.batch } : {}),
    ...(r.st === "paid" ? { utr: r.pay?.ref, paidOn: r.pay?.on } : {}),
    hist: [entry(status, by, legacy ? "Added from records made before the ledger" : `${TYPE_LABEL[r.ty]} approved`)],
  };
  try { await Payable.updateOne({ source: doc.source, sourceId: r._id }, { $setOnInsert: doc }, { upsert: true }); }
  catch (e) { if (!isDup(e)) throw e; } // two callers at once: the other one made it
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
      try {
        await Payable.create({
          cid: s.cid, uid: s.uid, source: "salary", sourceId: s._id, amount: s.net, month: s.m, label: `Salary ${monthLabel(s.m)}`,
          dueDate: s.payDate, status, createdBy: by?._id, ...(s.paid ? { paidOn: s.payDate } : {}),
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
  const select = "no items total by bn st ref on at pbn pat ledger mode source rbn rat why paidN failN paidTotal";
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
  const fin = (await User.find({ cid, fin: true, active: true, exited: { $ne: true } }).select("email").lean()).map((x: A) => x.email);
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
  await inTxn(async (session) => {
    const ok = await Batch.updateOne({ _id: b._id, st: "prepared" }, { $set: { st: "released", rby: u._id, rbn: u.name, rat: new Date() }, $inc: { __v: 1 } }, { session });
    if (!ok.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
    const res = await Payable.updateMany({ batchId: b._id, status: "batched" }, { $set: { status: "released", releasedBy: u._id }, $push: { hist: entry("released", u, `Batch #${b.no}`) }, $inc: { __v: 1 } }, { session });
    if (res.modifiedCount !== b.items.length) throw new HttpError(409, "Some payments in this batch changed meanwhile. Reload the list.");
  });
  await audit(u, "release", "payment", b._id, `Batch #${b.no} released (prepared by ${b.bn}), Rs ${b.total}`);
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

/**
 * Record what the bank did with a released batch. Until bank result files are supported (Phase 4d) this is entered by hand,
 * so it needs a reason, someone other than the preparer, and a two-step-login session.
 * Failed lines go back to "approved" with their reason and join a later batch; every other line is paid.
 */
export async function settleBatch(u: SessionUser, id: string, d: { ref: string; on?: string; reason: string; failed?: { id: string; reason: string }[] }) {
  const g = await gate(u, "payment.release");
  const b = await batchFor(u, id);
  if (!b.ledger) throw new HttpError(400, "This batch was made before the ledger.");
  if (b.st === "paid") throw new HttpError(400, "This batch is already settled");
  if (b.st !== "released") throw new HttpError(400, "Release the batch before recording the bank's result.");
  if (String(b.by) === String(u._id)) throw new HttpError(403, "You prepared this batch, so someone else must record the bank's result (maker-checker).");
  await assertBatchReach(u, g, b, "settle");
  requireMfa(u);
  const on = isDate(d.on) ? d.on : todayIST();
  const failed = new Map((d.failed ?? []).map((f) => [f.id, f.reason]));
  const inBatch = new Set(b.items.map(String));
  for (const fid of failed.keys()) if (!inBatch.has(fid)) throw new HttpError(400, "A failed line is not part of this batch.");

  let paidRows: A[] = [];
  await inTxn(async (session) => {
    const rows: A[] = await Payable.find({ batchId: b._id, status: "released" }).session(session).lean();
    if (rows.length !== b.items.length) throw new HttpError(409, "Some payments in this batch changed meanwhile. Reload the list.");
    paidRows = rows.filter((r) => !failed.has(String(r._id)));
    const paidTotal = paidRows.reduce((a, r) => a + r.amount, 0);
    const ok = await Batch.updateOne({ _id: b._id, st: "released" },
      { $set: { st: "paid", ref: d.ref, on, pby: u._id, pbn: u.name, pat: new Date(), why: d.reason, paidN: paidRows.length, failN: failed.size, paidTotal }, $inc: { __v: 1 } }, { session });
    if (!ok.modifiedCount) throw new HttpError(409, "This batch changed meanwhile. Reload the list.");
    const ops: A[] = rows.map((r) => failed.has(String(r._id))
      ? { updateOne: { filter: { _id: r._id, status: "released" }, update: { $set: { status: "approved", failReason: failed.get(String(r._id)) }, $unset: { batchId: 1, lineRef: 1 }, $push: { hist: entry("failed", u, `Batch #${b.no}: ${failed.get(String(r._id))}`) }, $inc: { __v: 1 } } } }
      : { updateOne: { filter: { _id: r._id, status: "released" }, update: { $set: { status: "paid", utr: d.ref, paidOn: on }, $push: { hist: entry("paid", u, `Batch #${b.no}, ref ${d.ref}. ${d.reason}`) }, $inc: { __v: 1 } } } });
    const res = await Payable.bulkWrite(ops, { session });
    if (res.modifiedCount !== rows.length) throw new HttpError(409, "Some payments in this batch changed meanwhile. Reload the list.");
    // the source records follow the ledger
    for (const r of paidRows) {
      if (r.source === "salary") await Payslip.updateOne({ _id: r.sourceId }, { $set: { paid: true, payDate: on }, $inc: { __v: 1 } }, { session });
      else {
        const set: A = { st: "paid", pay: { ref: d.ref, on, batch: b._id } };
        if (r.source === "loan") set["d.start"] = addMonths(on.slice(0, 7), 1); // EMIs start the month after payment
        await Req.updateOne({ _id: r.sourceId, st: "approved" }, { $set: set, $inc: { __v: 1 } }, { session });
      }
    }
  });

  const emps = await User.find({ _id: { $in: paidRows.map((r) => r.uid) } }).select("email name").lean();
  const byId = new Map(emps.map((e: A) => [String(e._id), e]));
  await sendBatch(u.cid, paidRows.flatMap((r) => {
    const e: A = byId.get(String(r.uid));
    return e ? [{ to: e.email, subject: "Your payment has been made", html: layout("Payment made", `Hello ${e.name}, Rs ${r.amount} for ${r.label} was paid on ${on}.`, [["Reference", d.ref]]) }] : [];
  }));
  await audit(u, "paid", "payment", b._id, `Batch #${b.no} settled by hand: ${paidRows.length} paid, ${failed.size} failed, ref ${d.ref}. ${d.reason}`);
  return { paid: paidRows.length, failed: failed.size };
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

/** Rows for the bank file of a batch (full account numbers: two-step login and a release or prepare right). */
export async function batchFileRows(u: SessionUser, id: string) {
  const actor = await loadActor(u);
  const b = await batchFor(u, id);
  if (!b.ledger) throw new HttpError(400, "This batch was made before the ledger.");
  const rows: A[] = await Payable.find({ batchId: b._id }).sort({ lineRef: 1 }).lean();
  const emps = new Map((await User.find({ _id: { $in: rows.map((r) => r.uid) } }).select("name eid bank acc ifsc mgr branchId deptId teamId branch dept").lean()).map((e: A) => [String(e._id), e]));
  const allowed = (e: A) => !!e && (can(actor, "payment.prepare", targetOf(e)) || can(actor, "payment.release", targetOf(e)));
  if (rows.some((r) => !allowed(emps.get(String(r.uid))))) throw new HttpError(403, "Not allowed");
  requireMfa(u);
  await audit(u, "download", "payment", b._id, `Bank file for batch #${b.no}`);
  return {
    no: b.no,
    header: ["Line ref", "Name", "Emp ID", "Type", "Details", "Amount", "Mode", "Bank", "Account number", "IFSC"],
    rows: rows.map((r) => { const e: A = emps.get(String(r.uid)) ?? {}; return [r.lineRef, e.name, e.eid, SOURCE_LABEL[r.source], r.label, r.amount, r.mode, e.bank, dec(e.acc), e.ifsc]; }), // acc is stored encrypted; lean() skips the getter
  };
}
