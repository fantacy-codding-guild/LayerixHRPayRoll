/**
 * Pre-payroll check (Phase 5, F18): what will go wrong in a month's payroll, before it does.
 * Blockers stop publishing; warnings are shown with who is affected and how to fix it.
 */
import { Company, Payslip, Req, User } from "./models";
import { HttpError } from "./api";
import { daysInMonth, monthSummary, payrollFilter } from "./payroll";
import { branchState, loadCtx } from "./payservice";
import { holidayDates, isLocked, weeklyOffOf } from "./workflow";
import { stateOf, ruleFor } from "./ptrules";
import { todayIST } from "./dates";
import { esiDue, payRules } from "./salary";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export type Issue = { code: string; level: "block" | "warn"; title: string; fix: string; href?: string; people: { _id: string; name: string; eid?: string }[] };

const who = (e: A) => ({ _id: String(e._id), name: e.name, eid: e.eid });

/** `only`: limit to these employees (branch payroll); null = the whole company. */
export async function precheck(cid: unknown, m: string, only: unknown[] | null = null) {
  const inReach = (id: unknown) => !only || only.some((x) => String(x) === String(id));
  const co: A = await Company.findById(cid).lean();
  const monthEnd = `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
  const emps: A[] = (await User.find(payrollFilter(cid, m, false)).select("name eid basic hra ta sp doj lwd exited pf uan esic esicNo pan acc ifsc branch branchId gender").lean())
    .filter((e) => (!e.doj || e.doj <= monthEnd) && inReach(e._id));
  const slips: A[] = (await Payslip.find({ cid, m }).select("uid wd lop cl ml net tds pub").lean()).filter((s: A) => inReach(s.uid));
  const slipOf = new Map(slips.map((s) => [String(s.uid), s]));
  const byId = new Map(emps.map((e) => [String(e._id), e]));
  const issues: Issue[] = [];
  const add = (code: string, level: Issue["level"], title: string, fix: string, people: A[], href?: string) => { if (people.length) issues.push({ code, level, title, fix, href, people: people.map(who) }); };

  // ---- blockers
  add("no-salary", "warn", "No salary structure: no payslip will be made", "Enter Basic and allowances on the employee's page.", emps.filter((e) => !(e.basic > 0)), "/hr/employees");
  const seen = new Map<string, A[]>();
  for (const e of emps) if (e.eid) (seen.get(e.eid) ?? seen.set(e.eid, []).get(e.eid)!).push(e);
  add("dup-eid", "block", "The same Emp ID is used twice", "Give each employee their own Emp ID: statutory files and bank files depend on it.", [...seen.values()].filter((x) => x.length > 1).flat(), "/hr/employees");
  add("neg-net", "block", "Net pay below zero", "Reduce the advance, loan EMI or other deductions on the payslip.", slips.filter((s) => (s.net ?? 0) < 0).map((s) => byId.get(String(s.uid))).filter(Boolean));
  add("days", "block", "Leave and absent days add up to more than the working days", "Correct the days on the payslip.", slips.filter((s) => (s.lop || 0) + (s.cl || 0) + (s.ml || 0) > (s.wd || 0)).map((s) => byId.get(String(s.uid))).filter(Boolean));

  // ---- warnings
  const paid = emps.filter((e) => e.basic > 0);
  add("not-generated", "warn", "Payslip not generated yet", "Press Generate payslips.", paid.filter((e) => !slipOf.has(String(e._id))));
  add("no-bank", "warn", "No bank account or IFSC: salary can't go in the bank file", "Add bank details on the employee's page, or pay them another way.", paid.filter((e) => !e.acc || !e.ifsc), "/hr/employees");
  add("no-uan", "warn", "PF is on but there is no UAN", "Add the UAN, or the PF ECR file will skip them.", paid.filter((e) => e.pf !== false && !e.uan), "/hr/employees");
  const rules = payRules(co);
  add("esic-off", "warn", "Pay is within the ESIC limit but ESIC is off", "Tick ESIC on the employee's page, unless they are exempt.", paid.filter((e) => !e.esic && esiDue(e, rules, m)), "/hr/employees");
  // CA-CONFIRM: the approved salary sheet has Basic at 40% of the gross
  add("low-basic", "warn", "PF is worked on a Basic that is under half of the pay", "This follows the approved salary sheet. The labour code counts at least half of the pay as wages: ask your auditor which method applies, then choose it under Settings, Salary structure.",
    rules.wageRule === "basic" ? paid.filter((e) => e.pf !== false && e.basic * 2 < (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0)) : [], "/hr/settings");
  add("no-esic", "warn", "ESIC is on but there is no ESIC number", "Add the ESIC IP number.", paid.filter((e) => e.esic && !e.esicNo), "/hr/employees");
  add("no-pan", "warn", "TDS may apply but there is no PAN (a higher rate applies)", "Add the PAN.", paid.filter((e) => !e.pan && ((slipOf.get(String(e._id))?.tds ?? 0) > 0 || co?.tdsAuto)), "/hr/employees");
  add("leaving", "warn", "Leaving this month: plan the full and final settlement", "Settle leave encashment, notice pay, gratuity and recoveries in the final payslip.", paid.filter((e) => e.exited && e.lwd && String(e.lwd).startsWith(m)));

  const ctx = co?.ptAuto || co?.autoSync !== false ? await loadCtx(cid, m, paid.map((e) => e._id)) : null;
  if (co?.ptAuto && ctx) {
    const noState = [], noSlabs = [], mhNoGender = [];
    for (const e of paid) {
      const raw = branchState(e, ctx), st = stateOf(raw);
      if (!st) noState.push(e);
      else if (!st.none && !ruleFor(st, m)) noSlabs.push(e);
      else if (st.code === "MH" && !e.gender) mhNoGender.push(e);
    }
    add("pt-state", "warn", "Branch has no state (or an unknown one): professional tax not worked out", "Set the branch's state under Organisation.", noState, "/hr/org");
    add("pt-slabs", "warn", "PT slabs for this state aren't loaded yet", "Enter PT by hand on these payslips.", noSlabs);
    add("pt-gender", "warn", "Maharashtra: gender not recorded (women up to Rs 25,000 are exempt)", "Set gender on the employee's page.", mhNoGender, "/hr/employees");
  }

  if (co?.autoSync !== false && ctx) {
    const today = todayIST();
    const gaps = paid.filter((e) => monthSummary(m, { weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, e.branch), att: (ctx.att.get(String(e._id)) ?? []).map((a: A) => ({ d: a.d, s: a.s })), leaves: [], today, doj: e.doj, lwd: e.exited ? e.lwd : undefined }).unmarked.length > 0);
    add("unmarked", "warn", "Attendance not marked on some working days (counted as loss of pay)", "Mark attendance or approve leave, then Sync attendance.", gaps, "/hr/attendance");
  }
  const pendingLeave: A[] = (await Req.find({ cid, ty: "leave", st: "pending", "d.from": { $lte: monthEnd }, "d.to": { $gte: `${m}-01` } }).select("uid").lean()).filter((r: A) => inReach(r.uid));
  add("leave-pending", "warn", "Leave requests in this month still waiting for approval", "Approve or reject them before running payroll.", [...new Set(pendingLeave.map((r) => String(r.uid)))].map((id) => byId.get(id)).filter(Boolean), "/hr/approvals");

  const blockers = issues.filter((i) => i.level === "block");
  return { m, locked: isLocked(co, m), ok: !blockers.length, blockers, warnings: issues.filter((i) => i.level === "warn") };
}

/** Throws when the month can't be published, naming the first problems. */
export async function assertPublishable(cid: unknown, m: string, only: unknown[] | null = null) {
  const r = await precheck(cid, m, only);
  const real = r.blockers;
  if (real.length) {
    throw new HttpError(400, `Fix these before publishing: ${real.map((b) => `${b.title} (${b.people.slice(0, 3).map((p) => p.name).join(", ")}${b.people.length > 3 ? "…" : ""})`).join("; ")}`);
  }
}
