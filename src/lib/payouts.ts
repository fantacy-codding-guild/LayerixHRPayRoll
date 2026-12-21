import { Types } from "mongoose";
import { Batch, Branch, Company, Department, Payable, PayoutSchedule, Req, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { PAYABLE_TYPES, payAmount } from "./consts";
import { addDays, nowTimeIST, todayIST } from "./dates";
import { layout, sendMail } from "./mail";
import { loadActor, reachFilter } from "./org";
import { hasCompanyWide } from "./permissions";
import { CLAIM_SOURCES, describe, dueFor, nextPayout, payoutDates, pickSchedule, reminderFor, type Sched } from "./schedule";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/**
 * Payout calendar (Phase 4b) and the settled-till report (Phase 4e).
 * Schedules say when salary and claims go out; every payable gets the due date of its schedule's next payout after the
 * cut-off. A cron reminds HR and finance before each payout (totals and a link only). The report splits a date range into
 * paid / pending / upcoming / in approval.
 */

const OPEN = ["approved", "held", "batched", "released"];

/** First visit: a salary schedule on the company's salary day and a claims schedule on the 5th and 20th. */
export async function ensureSchedules(cid: unknown) {
  if (await PayoutSchedule.exists({ cid })) return;
  const co: A = await Company.findById(cid).select("salaryDay").lean();
  await PayoutSchedule.insertMany([
    { cid, name: "Salary", sources: ["salary"], freq: "monthly", days: [co?.salaryDay ?? 1], time: "10:00", cutoffDays: 0, remindDays: 3, scope: "all" },
    { cid, name: "Reimbursements and claims", sources: CLAIM_SOURCES, freq: "monthly", days: [5, 20], time: "10:00", cutoffDays: 2, remindDays: 3, scope: "all" },
  ]);
}

async function viewer(u: SessionUser) {
  const actor = await loadActor(u);
  if (!actor.grants.some((g) => g.perms.includes("payable.view"))) throw new HttpError(403, "Not allowed");
  return actor;
}

const plain = (s: A) => ({
  id: String(s._id), name: s.name, sources: s.sources, freq: s.freq, days: s.days, weekday: s.weekday, anchor: s.anchor, time: s.time,
  cutoffDays: s.cutoffDays, remindDays: s.remindDays, scope: s.scope, scopeIds: s.scopeIds, active: s.active !== false, text: describe(s),
});

/** Schedules, each with its next payouts, and the calendar of payout dates from `from` to `to`. */
export async function calendar(u: SessionUser, from: string, to: string) {
  const actor = await viewer(u);
  await ensureSchedules(u.cid);
  const list: A[] = await PayoutSchedule.find({ cid: u.cid }).sort({ createdAt: 1 }).lean();
  const today = todayIST();
  const days = new Map<string, { date: string; items: { id: string; name: string; time: string }[] }>();
  for (const s of list.filter((x) => x.active !== false))
    for (const d of payoutDates(s, from, to)) {
      const e = days.get(d) ?? { date: d, items: [] };
      e.items.push({ id: String(s._id), name: s.name, time: s.time });
      days.set(d, e);
    }
  return {
    schedules: list.map((s) => ({ ...plain(s), next: payoutDates(s, today, addDays(today, 120)).slice(0, 3) })),
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    canEdit: hasCompanyWide(actor, "payroll.schedule"),
    dualAbove: ((await Company.findById(u.cid).select("dualAbove").lean()) as A)?.dualAbove ?? 0,
    ...(hasCompanyWide(actor, "payroll.schedule") ? await pickLists(u.cid) : {}),
  };
}

/** Names to choose from when a schedule covers a branch, a department or chosen people (no pay or bank data). */
async function pickLists(cid: unknown) {
  const [co, br, dp, ppl] = await Promise.all([
    Company.findById(cid).select("branches departments").lean() as Promise<A>,
    Branch.find({ cid, active: true }).select("name").lean(),
    Department.find({ cid, active: true }).select("name").lean(),
    User.find({ cid, active: true, exited: { $ne: true }, deletedAt: null }).select("name eid").sort({ name: 1 }).limit(2000).lean(),
  ]);
  const names = (a: string[], b: A[]) => [...new Set([...(a ?? []), ...b.map((x) => x.name)])].filter(Boolean).sort();
  return { branches: names(co?.branches, br), departments: names(co?.departments, dp), people: ppl.map((p: A) => ({ id: String(p._id), name: p.name, eid: p.eid })) };
}

// ---------------- due dates ----------------

/** Which schedule pays this person for this kind of payment, and when, for an item that became payable on `approvedOn`. */
export async function dueDateFor(cid: unknown, uid: unknown, source: string, approvedOn: string) {
  await ensureSchedules(cid);
  const [list, emp] = await Promise.all([
    PayoutSchedule.find({ cid, active: { $ne: false } }).lean() as Promise<A[]>,
    User.findById(uid).select("branchId deptId branch dept").lean() as Promise<A>,
  ]);
  const s = pickSchedule(list as Sched[], { _id: uid, ...(emp ?? {}) }, source) as A;
  return s ? { dueDate: dueFor(s, approvedOn) ?? approvedOn, payGroupId: s._id } : { dueDate: approvedOn, payGroupId: undefined };
}

/** After a schedule change: give every waiting item the due date of its (possibly new) schedule. Batched items keep theirs. */
export async function recomputeDue(cid: unknown) {
  const list: A[] = await PayoutSchedule.find({ cid, active: { $ne: false } }).lean();
  const rows: A[] = await Payable.find({ cid, status: { $in: ["approved", "held"] } }).select("uid source dueDate approvedOn createdAt payGroupId").lean();
  const emps = new Map((await User.find({ _id: { $in: [...new Set(rows.map((r) => String(r.uid)))] } }).select("branchId deptId branch dept").lean()).map((e: A) => [String(e._id), e]));
  let n = 0;
  for (const r of rows) {
    const s = pickSchedule(list as Sched[], { _id: r.uid, ...(emps.get(String(r.uid)) ?? {}) }, r.source) as A;
    const set: A = { payGroupId: s?._id ?? null };
    if (r.source !== "salary") { // salary is due on its payslip's salary date
      const on = r.approvedOn ?? new Date(new Date(r.createdAt).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
      set.dueDate = s ? dueFor(s, on) ?? on : on;
    }
    if (String(set.payGroupId) !== String(r.payGroupId) || (set.dueDate && set.dueDate !== r.dueDate)) { await Payable.updateOne({ _id: r._id }, { $set: set }); n++; }
  }
  return n;
}

export type SchedInput = {
  name: string; sources: string[]; freq: "monthly" | "weekly" | "fortnightly"; days?: number[]; weekday?: number; anchor?: string;
  time: string; cutoffDays: number; remindDays: number; scope: "all" | "branch" | "dept" | "people"; scopeIds?: string[]; active?: boolean;
};

/** Create or change a schedule (company-wide payroll.schedule). A salary schedule on one day also sets the company's salary day. */
export async function saveSchedule(u: SessionUser, d: SchedInput, id?: string) {
  const actor = await loadActor(u);
  if (!hasCompanyWide(actor, "payroll.schedule")) throw new HttpError(403, "Only someone who sets payout calendars for the whole company can change this.");
  if (d.freq === "monthly" && !d.days?.length) throw new HttpError(400, "Pick at least one day of the month");
  if (d.freq === "fortnightly" && !d.anchor) throw new HttpError(400, "Pick the first payout date for an every-14-days schedule");
  if (d.scope !== "all" && !d.scopeIds?.length) throw new HttpError(400, "Pick who this schedule covers");
  const doc = {
    name: d.name, sources: [...new Set(d.sources)], freq: d.freq, days: d.freq === "monthly" ? [...new Set(d.days)].sort((a, b) => a - b) : [],
    weekday: d.freq === "weekly" ? d.weekday ?? 5 : undefined, anchor: d.freq === "fortnightly" ? d.anchor : undefined,
    time: d.time, cutoffDays: d.cutoffDays, remindDays: d.remindDays, scope: d.scope, scopeIds: d.scope === "all" ? [] : d.scopeIds, active: d.active !== false, by: u._id, bn: u.name,
  };
  let s: A;
  if (id) {
    if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Schedule not found");
    s = await PayoutSchedule.findOneAndUpdate({ _id: id, cid: u.cid }, { $set: doc }, { new: true });
    if (!s) throw new HttpError(404, "Schedule not found");
  } else s = await PayoutSchedule.create({ cid: u.cid, ...doc });
  if (doc.active && doc.scope === "all" && doc.freq === "monthly" && doc.sources.length === 1 && doc.sources[0] === "salary" && doc.days.length === 1)
    await Company.updateOne({ _id: u.cid }, { $set: { salaryDay: doc.days[0] } }); // new payslips get this salary date
  const moved = await recomputeDue(u.cid);
  await audit(u, id ? "edit" : "create", "payout-schedule", s._id, `${doc.name}: ${describe(doc as Sched)}${doc.active ? "" : " (off)"}; ${moved} waiting payment(s) re-dated`);
  return { id: String(s._id), moved };
}

/** The amount above which a payment batch needs two different people to release it (0 = one is enough). */
export async function setDualAbove(u: SessionUser, amount: number) {
  const actor = await loadActor(u);
  if (!hasCompanyWide(actor, "payroll.schedule")) throw new HttpError(403, "Only someone who sets payout calendars for the whole company can change this.");
  await Company.updateOne({ _id: u.cid }, { $set: { dualAbove: amount } });
  await audit(u, "edit", "payment-policy", u.cid, amount ? `Batches above Rs ${amount} now need two people to release` : "Second release approval turned off");
}

// ---------------- banner ----------------

/** The next payout of each active schedule with what is due by then (only people in reach). */
export async function nextPayouts(u: SessionUser) {
  const actor = await viewer(u);
  await ensureSchedules(u.cid);
  const list: A[] = await PayoutSchedule.find({ cid: u.cid, active: { $ne: false } }).lean();
  const reach = reachFilter(actor, "payable.view");
  const uidIn = Object.keys(reach).length ? { uid: { $in: (await User.find({ cid: u.cid, ...reach }).select("_id").lean()).map((x: A) => x._id) } } : {};
  const today = todayIST();
  const out = [];
  for (const s of list) {
    const date = nextPayout(s, today);
    if (!date) continue;
    const rows: A[] = await Payable.find({ cid: u.cid, payGroupId: s._id, status: { $in: OPEN }, dueDate: { $lte: date }, ...uidIn }).select("amount status").lean();
    out.push({ id: String(s._id), name: s.name, date, time: s.time, n: rows.length, amount: rows.reduce((a, r) => a + r.amount, 0), unbatched: rows.filter((r) => r.status === "approved" || r.status === "held").length });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------- reminders (cron) ----------------

/**
 * Called by the cron (hourly is ideal). For each schedule whose reminder is due, email HR and finance once:
 * the payout date, how many payments and the total. No names, no bank details, just a link.
 */
export async function runReminders() {
  const today = todayIST(), now = nowTimeIST();
  let sent = 0;
  for (const s of (await PayoutSchedule.find({ active: { $ne: false } }).lean()) as A[]) {
    const date = reminderFor(s, today, now, s.sent ?? []);
    if (!date) continue;
    // claim the reminder first: two cron runs at once send it once
    const won = await PayoutSchedule.updateOne({ _id: s._id, sent: { $ne: date } }, { $push: { sent: { $each: [date], $slice: -36 } } });
    if (!won.modifiedCount) continue;
    const rows: A[] = await Payable.find({ cid: s.cid, payGroupId: s._id, status: { $in: OPEN }, dueDate: { $lte: date } }).select("amount status").lean();
    const total = rows.reduce((a, r) => a + r.amount, 0), waiting = rows.filter((r) => r.status === "approved" || r.status === "held").length;
    const co: A = await Company.findById(s.cid).select("mail name").lean();
    const staff = (await User.find({ cid: s.cid, active: true, exited: { $ne: true }, deletedAt: null, $or: [{ role: { $in: ["hr", "fin"] } }, { fin: true }] }).select("email").lean()).map((x: A) => x.email);
    const to = [...new Set([...(co?.mail?.financeEmail || "").split(",").map((x: string) => x.trim()).filter(Boolean), ...staff])];
    if (to.length) {
      await sendMail(to, `Payout on ${date}: ${rows.length} payment(s), Rs ${total} (${s.name})`,
        layout(`${s.name}: payout on ${date} at ${s.time}`, `${rows.length} payment(s) are due by this payout.${waiting ? ` ${waiting} still need to be put in a batch.` : " All are in a batch."} Open Payments to prepare and release them.`,
          [["Payout date", `${date} ${s.time}`], ["Payments", String(rows.length)], ["Total", `Rs ${total}`], ["Not yet in a batch", String(waiting)]], { label: "Open payments", path: "/payments" }),
        { cid: s.cid, cc: co?.mail?.cc });
    }
    sent++;
  }
  return { sent };
}

// ---------------- settled-till report (Phase 4e) ----------------

/**
 * For payments due from `from` to `to`: Paid, Pending (due, not paid), Upcoming (due later than today, not paid),
 * which together are every approved item in the range, plus In approval (claims still being approved, raised in the range).
 * Also: failed lines waiting to be paid again, a reconciliation per batch, and the date everything is settled till.
 */
export async function settledReport(u: SessionUser, from: string, to: string, group?: string) {
  const actor = await viewer(u);
  const reach = reachFilter(actor, "payable.view");
  const people = Object.keys(reach).length ? (await User.find({ cid: u.cid, ...reach }).select("_id").lean()).map((x: A) => x._id) : null;
  const uidIn = people ? { uid: { $in: people } } : {};
  const grp = group && Types.ObjectId.isValid(group) ? { payGroupId: new Types.ObjectId(group) } : {};
  const today = todayIST();
  const rows: A[] = await Payable.find({ cid: u.cid, status: { $ne: "cancelled" }, dueDate: { $gte: from, $lte: to }, ...uidIn, ...grp }).select("amount status dueDate paidOn source failReason batchId").lean();
  const b = { paid: { n: 0, amt: 0 }, pending: { n: 0, amt: 0 }, upcoming: { n: 0, amt: 0 }, inApproval: { n: 0, amt: 0 } };
  for (const r of rows) {
    const k = r.status === "paid" ? "paid" : r.dueDate <= today ? "pending" : "upcoming";
    b[k].n++; b[k].amt += r.amount;
  }
  const pend: A[] = await Req.find({ cid: u.cid, ty: { $in: PAYABLE_TYPES }, st: "pending", createdAt: { $gte: new Date(from + "T00:00:00+05:30"), $lte: new Date(to + "T23:59:59+05:30") }, ...uidIn }).select("ty d").lean();
  for (const r of pend) { b.inApproval.n++; b.inApproval.amt += r.ty === "exp" ? r.d?.amt ?? r.d?.apAmt ?? 0 : payAmount(r); }

  const failed = rows.filter((r) => r.status === "approved" && r.failReason).map((r) => ({ id: String(r._id), amount: r.amount, dueDate: r.dueDate, reason: r.failReason }));
  const firstOpen: A = await Payable.findOne({ cid: u.cid, status: { $in: OPEN }, ...uidIn, ...grp }).sort({ dueDate: 1 }).select("dueDate").lean();
  const lastPaid: A = await Payable.findOne({ cid: u.cid, status: "paid", ...uidIn, ...grp }).sort({ paidOn: -1 }).select("paidOn").lean();
  const settledTill = firstOpen?.dueDate ? addDays(firstOpen.dueDate, -1) : lastPaid?.paidOn ?? null;

  const batchIds = [...new Set(rows.filter((r) => r.batchId).map((r) => String(r.batchId)))];
  const batches: A[] = await Batch.find({ cid: u.cid, ledger: true, $or: [{ _id: { $in: batchIds } }, { at: { $gte: new Date(from + "T00:00:00+05:30"), $lte: new Date(to + "T23:59:59+05:30") } }] }).sort({ no: -1 }).limit(100).select("no st total paidTotal paidN failN items at").lean();
  const recon = [];
  for (const x of batches) {
    const lines: A[] = await Payable.find({ _id: { $in: x.items } }).select("amount status batchId uid").lean();
    if (people && lines.some((l) => !people.some((p: A) => String(p) === String(l.uid)))) continue; // a batch partly outside reach is not shown
    const open = lines.filter((l) => String(l.batchId) === String(x._id) && l.status !== "paid").reduce((a, l) => a + l.amount, 0);
    const paid = x.paidTotal ?? 0;
    recon.push({ no: x.no, st: x.st, total: x.total, paid, open, failed: x.total - paid - open, n: x.items.length, paidN: x.paidN ?? 0, failN: x.failN ?? 0, settled: open === 0 }); // total = paid + still open + failed (returned to the queue)
  }
  return { from, to, today, buckets: b, approvedTotal: b.paid.amt + b.pending.amt + b.upcoming.amt, approvedN: rows.length, failed, settledTill, batches: recon };
}
