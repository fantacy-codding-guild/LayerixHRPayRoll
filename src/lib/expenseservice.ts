// Itemised expense claims (Phase 3): categories, draft lines, submitting a report, team spend, receipt access.
import { Types } from "mongoose";
import { Company, Delegation, ExpenseCategory, ExpenseLine, Req, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { DEFAULT_CATEGORIES, claimed, computeLine, flagsFor, lineProblem, needsReceipt, type Category, type LineInput } from "./expenses";
import { holidayDates, notifyNext, snapshotSteps, weeklyOffOf } from "./workflow";
import { isDate, todayIST } from "./dates";
import { assertCan, loadActor, reachFilter, targetOf } from "./org";
import { can, holdsRole } from "./permissions";
import { actingFor } from "./approvals";
import { deleteReceipt } from "./files";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------- categories ----------------
/** Seeds the default categories once, taking bike and DA rates from the company's existing travel settings. */
export async function ensureCategories(cid: unknown) {
  if (await ExpenseCategory.exists({ cid })) return;
  const co: A = await Company.findById(cid).select("travel").lean();
  const t = co?.travel ?? {};
  const docs = DEFAULT_CATEGORIES.map((c) => ({
    ...c, cid,
    ...(c.key === "bike" && t.bikeRate != null ? { rate: t.bikeRate } : {}),
    ...(c.key === "da" ? { rateFoodProvided: t.daFood ?? c.rateFoodProvided, rateFoodNotProvided: t.daNoFood ?? c.rateFoodNotProvided } : {}),
  }));
  await ExpenseCategory.insertMany(docs, { ordered: false }).catch((e: A) => { if (e?.code !== 11000 && !e?.writeErrors) throw e; });
}

export async function categories(cid: unknown, all = false) {
  await ensureCategories(cid);
  return ExpenseCategory.find({ cid, ...(all ? {} : { active: true }) }).sort({ name: 1 }).lean();
}
const asCat = (c: A): Category => ({ ...c, id: String(c._id) });

// ---------------- draft lines ----------------
const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export async function saveLine(u: SessionUser, raw: A, id?: string) {
  const cat: A = await ExpenseCategory.findOne({ _id: raw.catId, cid: u.cid, active: true }).lean();
  if (!cat) throw new HttpError(400, "Choose a category");
  const c = asCat(cat);
  const i: LineInput = {
    date: str(raw.date, 10), km: Number(raw.km), foodProvided: !!raw.foodProvided, amount: Number(raw.amount),
    from: str(raw.from, 80), to: str(raw.to, 80), mode: str(raw.mode, 30), ticketRef: str(raw.ticketRef, 60),
    item: str(raw.item, 120), vendor: str(raw.vendor, 120), billNo: str(raw.billNo, 40), reason: str(raw.reason, 300),
  };
  if (!isDate(i.date) || i.date > todayIST()) throw new HttpError(400, "Enter the expense date (not in the future)");
  const problem = lineProblem(c, i);
  if (problem) throw new HttpError(400, problem);
  const { amount, rate } = computeLine(c, i); // computed on the server: a sent amount for km / DA lines is ignored

  if (c.kind === "per_day") {
    // one daily allowance per day, and none on a day of leave
    const dup = await ExpenseLine.exists({ cid: u.cid, uid: u._id, kind: "per_day", date: i.date, _id: { $ne: id }, $or: [{ st: "draft" }, { reqId: { $in: await liveReqIds(u) } }] });
    if (dup) throw new HttpError(409, "You already have a daily allowance for this date");
    if (await onLeave(u, i.date)) throw new HttpError(400, "You are on leave that day, so no daily allowance can be claimed");
  }
  const doc = id ? await ExpenseLine.findOne({ _id: id, cid: u.cid, uid: u._id }) : new ExpenseLine({ cid: u.cid, uid: u._id });
  if (!doc) throw new HttpError(404, "Line not found");
  if (doc.st !== "draft") throw new HttpError(400, "This line is already in a submitted claim");
  Object.assign(doc, { ...i, km: c.kind === "per_km" ? i.km : undefined, foodProvided: c.kind === "per_day" ? i.foodProvided : undefined,
    catId: cat._id, catName: cat.name, kind: c.kind, taxTreatment: c.taxTreatment, rate, amount });
  await doc.save();
  return doc;
}

async function liveReqIds(u: SessionUser) {
  return (await Req.find({ cid: u.cid, uid: u._id, ty: "exp", st: { $in: ["pending", "approved", "paid"] } }).select("_id").lean()).map((r: A) => r._id);
}
async function onLeave(u: SessionUser, date: string) {
  return !!(await Req.exists({ uid: u._id, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: date }, "d.to": { $gte: date } }));
}

export async function removeLine(u: SessionUser, id: string) {
  const doc: A = await ExpenseLine.findOne({ _id: id, cid: u.cid, uid: u._id });
  if (!doc) throw new HttpError(404, "Line not found");
  if (doc.st !== "draft") throw new HttpError(400, "This line is already in a submitted claim");
  for (const f of doc.receipts ?? []) await deleteReceipt(f.id);
  await doc.deleteOne();
}

/** Flags for each line, worked out from the company calendar, leave, limits and company-wide duplicate bills. */
async function computeFlags(u: SessionUser, lines: A[]) {
  const [co, cats] = await Promise.all([Company.findById(u.cid), ExpenseCategory.find({ cid: u.cid }).lean()]);
  const emp: A = await User.findById(u._id).select("branch").lean();
  const catById = new Map(cats.map((c: A) => [String(c._id), asCat(c)]));
  const months = [...new Set(lines.map((l) => l.date.slice(0, 7)))];
  // everything else this employee has claimed in those months (drafts and live claims), to check limits
  const others: A[] = await ExpenseLine.find({ cid: u.cid, uid: u._id, _id: { $nin: lines.map((l) => l._id) }, $or: months.map((m) => ({ date: { $regex: `^${m}` } })),
    $and: [{ $or: [{ st: "draft" }, { reqId: { $in: await liveReqIds(u) } }] }] }).select("catId date amount").lean();
  const leaves = await Req.find({ uid: u._id, ty: "leave", st: { $in: ["pending", "approved"] } }).select("d").lean();
  const leaveDates = new Set<string>();
  for (const l of leaves as A[]) for (let d = l.d.from; d <= l.d.to; d = new Date(Date.parse(d) + 86400e3).toISOString().slice(0, 10)) leaveDates.add(d);
  const bills = lines.filter((l) => l.billNo).map((l) => l.billNo);
  const dupes: A[] = bills.length ? await ExpenseLine.find({ cid: u.cid, billNo: { $in: bills }, _id: { $nin: lines.map((l) => l._id) } }).select("billNo amount reqId st").lean() : [];
  const deadReq = new Set((await Req.find({ _id: { $in: dupes.map((d) => d.reqId).filter(Boolean) }, st: { $in: ["rejected", "cancelled"] } }).select("_id").lean()).map((r: A) => String(r._id)));
  const today = todayIST();
  return lines.map((l) => {
    const c = catById.get(String(l.catId)) ?? ({ name: l.catName, kind: l.kind, taxTreatment: "reimbursement" } as Category);
    const sameDay = [...others, ...lines.filter((x) => x !== l)].filter((x) => String(x.catId) === String(l.catId) && x.date === l.date).reduce((a, x) => a + x.amount, 0);
    const sameMonth = [...others, ...lines.filter((x) => x !== l)].filter((x) => String(x.catId) === String(l.catId) && x.date.slice(0, 7) === l.date.slice(0, 7)).reduce((a, x) => a + x.amount, 0);
    const dup = !!l.billNo && dupes.some((d) => d.billNo === l.billNo && d.amount === l.amount && !(d.reqId && deadReq.has(String(d.reqId))));
    return flagsFor(c, l.date, l.amount, {
      weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, emp?.branch), leaveDates, today, claimDays: co?.policy?.claimDays ?? 30,
      sameDayCatTotal: sameDay, monthCatTotal: sameMonth, duplicateBill: dup, hasReceipt: (l.receipts ?? []).length > 0,
    });
  });
}

export async function draftsWithFlags(u: SessionUser) {
  const lines = await ExpenseLine.find({ cid: u.cid, uid: u._id, st: "draft" }).sort({ date: 1, createdAt: 1 }).lean();
  const flags = await computeFlags(u, lines);
  return lines.map((l: A, i: number) => ({ ...l, flags: flags[i] }));
}

/** Turns selected draft lines into one claim and starts the approval chain. */
export async function submitClaim(u: SessionUser, ids: string[], title: string) {
  if (!ids.length) throw new HttpError(400, "Choose the lines to claim");
  const lines: A[] = await ExpenseLine.find({ _id: { $in: ids }, cid: u.cid, uid: u._id, st: "draft" }).sort({ date: 1 }).lean();
  if (lines.length !== ids.length) throw new HttpError(400, "Some lines were not found or are already claimed");
  const cats = new Map((await ExpenseCategory.find({ cid: u.cid }).lean()).map((c: A) => [String(c._id), asCat(c)]));
  for (const l of lines) {
    const c = cats.get(String(l.catId));
    if (c?.receiptHard && needsReceipt(c, l.amount) && !(l.receipts ?? []).length) throw new HttpError(400, `Attach the bill for "${l.item || l.catName}" on ${l.date} before submitting`);
  }
  const flags = await computeFlags(u, lines);
  const emp: A = await User.findById(u._id);
  const d = {
    title: str(title, 80), from: lines[0].date, to: lines[lines.length - 1].date,
    lines: lines.map((l, i) => ({
      id: String(l._id), catId: l.catId, catName: l.catName, kind: l.kind, taxTreatment: l.taxTreatment, date: l.date,
      km: l.km, foodProvided: l.foodProvided, rate: l.rate, from: l.from, to: l.to, mode: l.mode, ticketRef: l.ticketRef,
      item: l.item, vendor: l.vendor, billNo: l.billNo, reason: l.reason, receipts: l.receipts ?? [],
      amount: l.amount, apAmt: l.amount, apSt: "pending", flags: flags[i],
    })),
    amt: claimed(lines), apAmt: claimed(lines), rev: [],
  };
  const steps = await snapshotSteps(emp, "exp", d);
  const r = await Req.create({ cid: u.cid, uid: u._id, ty: "exp", st: "pending", d, steps });
  // claim the drafts atomically; if any changed meanwhile, undo
  const moved = await ExpenseLine.updateMany({ _id: { $in: ids }, uid: u._id, st: "draft" }, { $set: { st: "submitted", reqId: r._id } });
  if (moved.modifiedCount !== ids.length) {
    await ExpenseLine.updateMany({ reqId: r._id }, { $set: { st: "draft" }, $unset: { reqId: 1 } });
    await r.deleteOne();
    throw new HttpError(409, "Your draft changed while submitting. Please try again.");
  }
  void notifyNext(r, emp);
  await audit(u, "create", "exp", r._id, `${u.name} claimed Rs ${d.amt} (${lines.length} line(s), ${d.from} to ${d.to})${flags.some((f) => f.length) ? ` with flags: ${[...new Set(flags.flat())].join(", ")}` : ""}`);
  return r;
}

/** A cancelled claim's lines go back to the employee's drafts so they can fix and resubmit them. */
export async function releaseLines(reqId: unknown) {
  await ExpenseLine.updateMany({ reqId, st: "submitted" }, { $set: { st: "draft" }, $unset: { reqId: 1 } });
}

// ---------------- team spend (R5) ----------------
/** Spend by person, category and month for the people `expense.view_team` covers. Claimed and approved amounts. */
export async function teamSpend(u: SessionUser, from: string, to: string) {
  const actor = await loadActor(u);
  if (!can(actor, "expense.view_team")) throw new HttpError(403, "Not allowed");
  const people: A[] = await User.find({ cid: u.cid, role: "emp", ...reachFilter(actor, "expense.view_team") }).select("name eid branch dept").lean();
  const ids = people.map((p) => p._id);
  const rows = await Req.aggregate([
    { $match: { cid: new Types.ObjectId(String(u.cid)), ty: "exp", st: { $in: ["pending", "approved", "paid"] }, uid: { $in: ids } } },
    { $unwind: "$d.lines" },
    { $match: { "d.lines.date": { $gte: `${from}-01`, $lte: `${to}-31` } } },
    { $group: {
      _id: { uid: "$uid", cat: "$d.lines.catName", m: { $substrBytes: ["$d.lines.date", 0, 7] } },
      claimed: { $sum: "$d.lines.amount" },
      approved: { $sum: { $cond: [{ $and: [{ $in: ["$st", ["approved", "paid"]] }, { $ne: ["$d.lines.apSt", "rejected"] }] }, "$d.lines.apAmt", 0] } },
      pending: { $sum: { $cond: [{ $eq: ["$st", "pending"] }, "$d.lines.apAmt", 0] } },
      lines: { $sum: 1 }, flagged: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$d.lines.flags", []] } }, 0] }, 1, 0] } },
    } },
  ]);
  const name = new Map(people.map((p) => [String(p._id), p]));
  return rows.map((x: A) => ({ uid: String(x._id.uid), name: name.get(String(x._id.uid))?.name, eid: name.get(String(x._id.uid))?.eid, branch: name.get(String(x._id.uid))?.branch, dept: name.get(String(x._id.uid))?.dept,
    cat: x._id.cat, m: x._id.m, claimed: r2(x.claimed), approved: r2(x.approved), pending: r2(x.pending), lines: x.lines, flagged: x.flagged }));
}

/** Drill-down: one person's lines in a period, with receipts and outcomes. 404 if they are outside the viewer's scope. */
export async function spendLines(u: SessionUser, uid: string, from: string, to: string) {
  const actor = await loadActor(u);
  const emp: A = await User.findOne({ _id: uid, cid: u.cid }).select("name mgr branchId deptId teamId branch dept").lean();
  assertCan(actor, "expense.view_team", emp);
  const reqs: A[] = await Req.find({ cid: u.cid, uid, ty: "exp", st: { $in: ["pending", "approved", "paid", "rejected"] } }).sort({ createdAt: -1 }).limit(200).lean();
  return reqs.flatMap((r) => (r.d.lines ?? []).filter((l: A) => l.date >= `${from}-01` && l.date <= `${to}-31`).map((l: A) => ({ ...l, reqId: String(r._id), reqSt: r.st })));
}

// ---------------- receipt access ----------------
/** May this person open a receipt? Owner; anyone whose expense.view_team covers the owner; an approver of the claim; HR. */
export async function assertReceiptAccess(u: SessionUser, fileId: string) {
  const oid = Types.ObjectId.isValid(fileId) ? new Types.ObjectId(fileId) : null;
  if (!oid) throw new HttpError(404, "Not found");
  const line: A = await ExpenseLine.findOne({ cid: u.cid, "receipts.id": oid }).select("uid reqId").lean();
  if (!line) throw new HttpError(404, "Not found");
  if (String(line.uid) === String(u._id)) return;
  const actor = await loadActor(u);
  const emp: A = await User.findById(line.uid).select("mgr branchId deptId teamId branch dept").lean();
  if (emp && (can(actor, "expense.view_team", targetOf(emp)) || holdsRole(actor, "hr_admin", targetOf(emp)))) return;
  if (line.reqId) {
    const r: A = await Req.findById(line.reqId).select("ty steps").lean();
    if (r?.steps?.some((s: A) => s.uid && String(s.uid) === String(u._id))) return; // a named approver of this claim
    // ...or their stand-in under a hand-off active today that covers this request type (same rule as approving)
    const today = todayIST();
    const dg = (await Delegation.find({ cid: u.cid, toUid: u._id, fromDate: { $lte: today }, toDate: { $gte: today } }).select("fromUid toUid fromDate toDate types").lean())
      .map((x: A) => ({ fromUid: String(x.fromUid), toUid: String(x.toUid), fromDate: x.fromDate, toDate: x.toDate, types: x.types }));
    const froms = actingFor(String(u._id), dg, today, r?.ty ?? "exp");
    if (r?.steps?.some((s: A) => s.uid && froms.has(String(s.uid)))) return;
    if (r?.steps?.some((s: A) => s.role && emp && holdsRole(actor, s.role, targetOf(emp)))) return;
  }
  throw new HttpError(404, "Not found");
}
