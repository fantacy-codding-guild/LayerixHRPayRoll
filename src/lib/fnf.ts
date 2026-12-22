/**
 * Full and final settlement (Phase 5, F21). Worked out from the record, edited by HR, approved by someone else, then
 * carried by the final month's payslip (lib/payservice.ts adjustments) so it is paid through the normal salary run.
 * // CA-CONFIRM: leave encashment (basic / 26 per day), notice pay (gross / 30 per day) and which leave types are encashed.
 */
import { Types } from "mongoose";
import { Company, FnF, Payslip, Req, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { assertCan, loadActor, targetOf } from "./org";
import { can } from "./permissions";
import { leaveBalances, isLocked } from "./workflow";
import { loanOutstanding } from "./payroll";
import { codeWages, gratuity } from "./statrates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type Line = { k: string; n: string; t: "e" | "d"; a: number; why?: string; auto?: boolean };

async function target(u: SessionUser, uid: string, perm: "payroll.run" | "payroll.publish" = "payroll.run") {
  if (!Types.ObjectId.isValid(uid)) throw new HttpError(404, "Not found");
  const actor = await loadActor(u);
  const e: A = await User.findOne({ _id: uid, cid: u.cid, del: { $ne: true } }).lean();
  assertCan(actor, "employee.view", e);
  // nobody prepares or approves their own settlement, whatever their rights
  if (String(e._id) === String(u._id)) throw new HttpError(403, "Someone else must handle your own full and final settlement");
  if (!can(actor, perm, targetOf(e)) || !can(actor, "salary.view", targetOf(e))) throw new HttpError(403, "Not allowed");
  if (!e.lwd) throw new HttpError(400, "Set the last working day first (mark the employee as leaving on their page)");
  return e;
}

/** The lines worked out from the record. `notice`: days short of the notice period, and who cut it short. */
export async function autoLines(e: A, notice?: { days: number; by: "emp" | "er" }): Promise<Line[]> {
  const co: A = await Company.findById(e.cid).lean();
  const lines: Line[] = [];
  const gross = (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0);
  const day = (e.basic || 0) / 26;
  // unused paid leave of the leaving year (types counted as paid leave: "cl")
  for (const b of await leaveBalances(e, co, String(e.lwd).slice(0, 4))) {
    if (b.p !== "cl" || !b.left) continue;
    lines.push({ k: `leave:${b.c}`, n: `Leave encashment: ${b.left} day(s) of ${b.n}`, t: "e", a: Math.round(day * b.left), why: `Rs ${e.basic} basic / 26 x ${b.left} days`, auto: true });
  }
  if (notice?.days) {
    const a = Math.round((gross / 30) * notice.days);
    lines.push(notice.by === "er"
      ? { k: "notice", n: `Pay in lieu of notice (${notice.days} days)`, t: "e", a, why: `Rs ${gross} gross / 30 x ${notice.days} days`, auto: true }
      : { k: "notice", n: `Notice period shortfall (${notice.days} days)`, t: "d", a, why: `Rs ${gross} gross / 30 x ${notice.days} days`, auto: true });
  }
  if (e.doj) {
    const g = gratuity(codeWages(e, String(e.lwd).slice(0, 7), !!co?.pfSp), e.doj, e.lwd);
    lines.push({ k: "gratuity", n: "Gratuity", t: "e", a: g.amt, why: g.why, auto: true });
  }
  const m = String(e.lwd).slice(0, 7);
  const loans: A[] = await Req.find({ cid: e.cid, uid: e._id, ty: "loan", st: "paid" }).select("d st").lean();
  const owed = loans.reduce((a, l) => a + loanOutstanding(l, m), 0); // after the final month's EMI
  if (owed > 0) lines.push({ k: "loan", n: "Loan / advance still owed", t: "d", a: owed, why: "Outstanding after the final month's EMI", auto: true });
  return lines;
}

const totals = (lines: Line[]) => {
  const earn = lines.filter((l) => l.t === "e").reduce((a, l) => a + (l.a || 0), 0);
  const ded = lines.filter((l) => l.t === "d").reduce((a, l) => a + (l.a || 0), 0);
  return { earn, ded, net: earn - ded };
};

export async function getFnf(u: SessionUser, uid: string) {
  const e = await target(u, uid);
  const f: A = await FnF.findOne({ cid: u.cid, uid: e._id }).lean();
  const m = String(e.lwd).slice(0, 7);
  const slip: A = await Payslip.findOne({ cid: u.cid, uid: e._id, m }).sort({ ps: -1 }).select("gross net pub").lean();
  const lines = f?.lines ?? (await autoLines(e));
  return {
    emp: { _id: e._id, name: e.name, eid: e.eid, doj: e.doj, lwd: e.lwd, desig: e.desig, basic: e.basic, gross: (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0) },
    fnf: f ? { ...f, lines } : { st: "new", lines, ...totals(lines) }, finalSlip: slip, m,
  };
}

/** Save the settlement as a draft (recomputes the automatic lines when asked). Not once approved. */
export async function saveFnf(u: SessionUser, uid: string, d: { lines?: Line[]; notice?: { days: number; by: "emp" | "er" }; refresh?: boolean; note?: string }) {
  const e = await target(u, uid);
  const cur: A = await FnF.findOne({ cid: u.cid, uid: e._id });
  if (cur && cur.st !== "draft") throw new HttpError(409, "This settlement is approved. Reopen it to change it.");
  let lines: Line[] = d.lines ?? cur?.lines ?? [];
  if (d.refresh || !lines.length) {
    const auto = await autoLines(e, d.notice);
    lines = [...auto, ...lines.filter((l) => !l.auto)];
  }
  const t = totals(lines);
  const f = await FnF.findOneAndUpdate({ cid: u.cid, uid: e._id }, { $set: { lwd: e.lwd, m: String(e.lwd).slice(0, 7), lines, ...t, st: "draft", by: u._id, bn: u.name, note: d.note }, $unset: { okBy: 1, okBn: 1, okAt: 1 } }, { upsert: true, new: true });
  await audit(u, "fnf-save", "employee", e._id, `F&F draft for ${e.name}: earnings Rs ${t.earn}, deductions Rs ${t.ded}, net Rs ${t.net}`);
  return { id: String(f._id), ...t };
}

/** A second person approves; the final payslip then carries it (it must still be a draft). */
export async function approveFnf(u: SessionUser, uid: string, ok: boolean) {
  const e = await target(u, uid, "payroll.publish");
  const f: A = await FnF.findOne({ cid: u.cid, uid: e._id });
  if (!f) throw new HttpError(404, "Save the settlement first");
  const co: A = await Company.findById(u.cid).lean();
  const slip: A = await Payslip.findOne({ cid: u.cid, uid: e._id, m: f.m }).sort({ ps: -1 }).select("pub finSt").lean(); // the last pay period carries F&F
  if (ok) {
    if (f.st !== "draft") throw new HttpError(409, "Already approved");
    if (String(f.by) === String(u._id)) throw new HttpError(403, "Someone other than the person who prepared it must approve it");
    if (slip?.finSt === "submitted" || slip?.finSt === "confirmed") throw new HttpError(409, `The ${f.m} payroll is with Finance. Withdraw it (or ask Finance to return it) first.`);
    if (slip?.pub || isLocked(co, f.m)) throw new HttpError(409, `The final payslip for ${f.m} is published or locked. Unpublish it so the settlement can go on it.`);
    f.st = "approved"; f.okBy = u._id; f.okBn = u.name; f.okAt = new Date();
  } else {
    if (f.st === "paid") throw new HttpError(409, "Already paid");
    if (slip?.pub) throw new HttpError(409, "Unpublish the final payslip before reopening the settlement");
    f.st = "draft"; f.okBy = undefined; f.okBn = undefined; f.okAt = undefined;
  }
  await f.save();
  await audit(u, ok ? "fnf-approve" : "fnf-reopen", "employee", e._id, `F&F for ${e.name}: net Rs ${f.net}`);
  return { st: f.st, m: f.m, slip: !!slip };
}
