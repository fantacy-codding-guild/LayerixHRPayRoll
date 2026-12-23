/**
 * Salary revisions with arrears (Phase 5, F20).
 * - The employee's structure changes from `eff` (YYYY-MM).
 * - Draft payslips from eff on are recalculated at the new rate.
 * - Published or locked months are never edited (payroll rule): their difference, for the days actually paid,
 *   becomes arrears on the next payslip that is generated or synced.  // CA-CONFIRM: arrears are not PF-able here
 * - Lower pay backdated creates no recovery: that needs a manual deduction and the employee's consent.
 */
import { Types } from "mongoose";
import { Company, Payslip, SalaryRev, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { assertCan, loadActor, targetOf } from "./org";
import { can } from "./permissions";
import { isLocked } from "./workflow";
import { loadCtx, recalcSlip } from "./payservice";
import { assertNotWithFinance } from "./finflow";
import { addMonths } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type Struct4 = { basic: number; hra: number; ta: number; sp: number };
const total = (x: Partial<Struct4>) => (x.basic || 0) + (x.hra || 0) + (x.ta || 0) + (x.sp || 0);
const thisMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);

/** Keeps a direct edit of someone's pay in the salary history (no arrears: use a salary revision for a backdated change). */
export async function notePayEdit(u: SessionUser, e: A, before: Partial<Struct4>, why: string) {
  const pick = (x: A) => ({ basic: x.basic, hra: x.hra, ta: x.ta, sp: x.sp });
  const old: A = pick(before), now: A = pick(e);
  if (Object.keys(old).some((k) => (old[k] || 0) !== (now[k] || 0))) await SalaryRev.create({ cid: u.cid, uid: e._id, eff: thisMonth(), old, now, why, by: u._id, bn: u.name });
}

/** Arrears for one paid month: the gross difference for the share of the month actually paid (payable days / working days). */
export const arrearFor = (old: Partial<Struct4>, now: Partial<Struct4>, pd: number, wd: number) =>
  wd > 0 ? Math.max(0, Math.round(((total(now) - total(old)) * pd) / wd)) : 0;

async function target(u: SessionUser, uid: string) {
  if (!Types.ObjectId.isValid(uid)) throw new HttpError(404, "Not found");
  const actor = await loadActor(u);
  const e: A = await User.findOne({ _id: uid, cid: u.cid, del: { $ne: true } });
  assertCan(actor, "employee.edit", e);
  if (!can(actor, "salary.view", targetOf(e))) throw new HttpError(403, "You can't see this person's salary");
  return { e, actor };
}

export async function listRevisions(u: SessionUser, uid: string) {
  const { e } = await target(u, uid);
  const items = await SalaryRev.find({ cid: u.cid, uid: e._id }).sort({ eff: -1, createdAt: -1 }).lean();
  return { items, now: { basic: e.basic || 0, hra: e.hra || 0, ta: e.ta || 0, sp: e.sp || 0 } };
}

/** Record a revision. `history` = a plain edit on the employee page (no arrears, effective this month). */
export async function reviseSalary(u: SessionUser, uid: string, d: Struct4 & { eff: string; why?: string }, history = false) {
  const { e } = await target(u, uid);
  if (String(e._id) === String(u._id)) throw new HttpError(403, "Someone else must change your own salary");
  const cur = thisMonth();
  if (d.eff > addMonths(cur, 3)) throw new HttpError(400, "A revision can start at most 3 months ahead");
  if (d.eff < addMonths(cur, -12)) throw new HttpError(400, "A revision can go back at most 12 months");
  const old = { basic: e.basic || 0, hra: e.hra || 0, ta: e.ta || 0, sp: e.sp || 0 };
  const now = { basic: d.basic, hra: d.hra, ta: d.ta, sp: d.sp };
  if (total(now) === total(old) && now.basic === old.basic) throw new HttpError(400, "The new salary is the same as the current one");

  const co: A = await Company.findById(u.cid);
  const slips: A[] = history ? [] : await Payslip.find({ cid: u.cid, uid: e._id, m: { $gte: d.eff } }).sort({ m: 1 });
  assertNotWithFinance(slips); // a payroll with Finance must come back first
  Object.assign(e, now);
  await e.save();
  // drafts: recalculate at the new rate. Published or locked: arrears.
  const arr: { m: string; a: number }[] = [];
  const drafts = slips.filter((s) => !s.pub && !isLocked(co, s.m));
  for (const s of slips) if (!drafts.includes(s)) { const a = arrearFor(old, now, s.pd ?? s.wd, s.wd); if (a) arr.push({ m: s.m, a }); }
  for (const s of drafts) { recalcSlip(s, e, co, await loadCtx(u.cid, s.m, [e._id]), false); await s.save(); }
  const rev = await SalaryRev.create({
    cid: u.cid, uid: e._id, eff: history ? cur : d.eff, old, now, why: d.why?.trim() || (history ? "Changed on the employee page" : undefined),
    by: u._id, bn: u.name, arr, arrTotal: arr.reduce((a, x) => a + x.a, 0),
  });
  await audit(u, "revise", "salary", e._id, `${e.name}: gross ${total(old)} -> ${total(now)} from ${rev.eff}${arr.length ? `; arrears Rs ${rev.arrTotal} for ${arr.map((x) => x.m).join(", ")}` : ""}${drafts.length ? `; ${drafts.length} draft payslip(s) recalculated` : ""}`);
  return { id: String(rev._id), arrears: rev.arrTotal, months: arr.length, recalculated: drafts.length };
}
