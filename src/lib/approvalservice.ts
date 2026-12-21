// Approval policies and delegations (Phase 2): validation beyond the schema, saving, auditing.
import { ApprovalPolicy, Branch, Delegation, Department, Role, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import { requireUser, type SessionUser } from "./auth";
import { loadActor } from "./org";
import { hasCompanyWide } from "./permissions";
import { isStepKind, STEP_LABEL } from "./approvals";
import { todayIST } from "./dates";
import type { delegationZ, policyZ } from "./validate";
import type { z } from "zod";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
/** Approval policies are company settings: company-wide settings.edit. */
export async function requirePolicyEditor() {
  const u = await requireUser();
  if (!hasCompanyWide(await loadActor(u), "settings.edit")) throw new HttpError(403, "Not allowed");
  return u;
}

const TYPE = { exp: "Expense claim", leave: "Leave", reimb: "Reimbursement", loan: "Loan / advance" } as Record<string, string>;

export async function savePolicy(u: SessionUser, d: z.infer<typeof policyZ>, id?: string) {
  const bad = d.steps.find((s) => !isStepKind(s));
  if (bad) throw new HttpError(400, `Unknown approval step: ${bad}`);
  for (const s of d.steps.filter((x) => x.startsWith("role:")))
    if (!(await Role.exists({ _id: s.slice(5), cid: u.cid }))) throw new HttpError(400, "A custom role in the steps was not found");
  if (d.maxAmount != null && d.maxAmount < d.minAmount) throw new HttpError(400, "The maximum must be at least the minimum");
  if (d.branchId && !(await Branch.exists({ _id: d.branchId, cid: u.cid }))) throw new HttpError(400, "Branch not found");
  if (d.deptId && !(await Department.exists({ _id: d.deptId, cid: u.cid }))) throw new HttpError(400, "Department not found");
  // two active policies for the same type, unit and an overlapping amount band would make the choice ambiguous
  if (d.active) {
    const clash = await ApprovalPolicy.findOne({
      cid: u.cid, type: d.type, active: true, branchId: d.branchId, deptId: d.deptId, ...(id ? { _id: { $ne: id } } : {}),
      minAmount: { $lte: d.maxAmount ?? Number.MAX_SAFE_INTEGER },
      $or: [{ maxAmount: null }, { maxAmount: { $gte: d.minAmount } }],
    }).lean() as A;
    if (clash) throw new HttpError(409, `This overlaps the amount band of "${clash.name || `${TYPE[d.type]} ${clash.minAmount}-${clash.maxAmount ?? "any"}`}" for the same branch and department`);
  }
  const p = id ? await ApprovalPolicy.findOne({ _id: id, cid: u.cid }) : new ApprovalPolicy({ cid: u.cid });
  if (!p) throw new HttpError(404, "Policy not found");
  Object.assign(p, d);
  await p.save();
  const chain = d.steps.map((s) => STEP_LABEL[s] ?? "Custom role").join(" -> ");
  await audit(u, id ? "update" : "create", "approval policy", p._id, `${TYPE[d.type]} ${d.minAmount}-${d.maxAmount ?? "any"}: ${chain}${d.active ? "" : " (inactive)"}`);
  return p;
}

export async function saveDelegation(u: SessionUser, d: z.infer<typeof delegationZ>, isAdmin: boolean) {
  const from = d.fromUid || String(u._id);
  if (from !== String(u._id) && !isAdmin) throw new HttpError(403, "You can only hand off your own approvals");
  if (from === d.toUid) throw new HttpError(400, "Choose someone else to approve for you");
  if (d.toDate < d.fromDate) throw new HttpError(400, "The end date is before the start date");
  if (d.toDate < todayIST()) throw new HttpError(400, "The end date is in the past");
  const [f, t]: A[] = await Promise.all([
    User.findOne({ _id: from, cid: u.cid, exited: { $ne: true } }).select("name").lean(),
    User.findOne({ _id: d.toUid, cid: u.cid, active: true, exited: { $ne: true } }).select("name").lean(),
  ]);
  if (!f || !t) throw new HttpError(400, "Person not found, not activated, or has left");
  const overlap = await Delegation.exists({ cid: u.cid, fromUid: from, fromDate: { $lte: d.toDate }, toDate: { $gte: d.fromDate } });
  if (overlap) throw new HttpError(409, `${f.name} already has a hand-off in these dates. Remove it first.`);
  const x = await Delegation.create({ ...d, cid: u.cid, fromUid: from, by: u._id });
  await audit(u, "create", "delegation", x._id, `${f.name}'s approvals -> ${t.name}, ${d.fromDate} to ${d.toDate}${d.types.length ? ` (${d.types.join(", ")})` : ""}${d.reason ? `: ${d.reason}` : ""}`);
  return x;
}

export async function removeDelegation(u: SessionUser, id: string, isAdmin: boolean) {
  const x: A = await Delegation.findOne({ _id: id, cid: u.cid });
  if (!x) throw new HttpError(404, "Not found");
  if (!isAdmin && String(x.fromUid) !== String(u._id)) throw new HttpError(404, "Not found");
  await x.deleteOne();
  await audit(u, "delete", "delegation", id, `Ended hand-off ${x.fromDate} to ${x.toDate}`);
}
