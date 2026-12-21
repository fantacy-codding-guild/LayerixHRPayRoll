/**
 * Branch-scoped payroll (Phase 6). Payroll screens work on the people the signed-in person can reach with a payroll
 * permission: company-wide HR sees everyone, branch HR only their branch. Uses the Phase 1 permission engine, so a
 * custom role held at branch scope works the same way.
 */
import { User } from "./models";
import { HttpError } from "./api";
import { requireMfa, type SessionUser } from "./auth";
import { hasCompanyWide, type Actor, type Perm } from "./permissions";
import { reachFilter, requirePerm } from "./org";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export type PayAccess = {
  u: SessionUser; actor: Actor; all: boolean;
  uids: unknown[] | null;                          // null = everyone in the company
  has: (uid: unknown) => boolean;
  slips: (extra?: Record<string, unknown>) => Record<string, unknown>; // Payslip filter for this person's reach
  emps: (extra?: Record<string, unknown>) => Record<string, unknown>;  // User filter for this person's reach
};

export async function payAccessFor(u: SessionUser, actor: Actor, perm: Perm = "payroll.run"): Promise<PayAccess> {
  const all = hasCompanyWide(actor, perm);
  const rf = all ? {} : reachFilter(actor, perm);
  const uids = all ? null : (await User.find({ cid: u.cid, role: "emp", ...rf }).select("_id").lean()).map((e: A) => e._id);
  const set = new Set((uids ?? []).map(String));
  return {
    u, actor, all, uids,
    has: (uid) => all || set.has(String(uid)),
    slips: (extra = {}) => ({ cid: u.cid, ...(uids ? { uid: { $in: uids } } : {}), ...extra }),
    emps: (extra = {}) => ({ ...extra, ...(all ? {} : { $and: [rf] }) }),
  };
}

/** The signed-in person's payroll reach; 403 without the permission at any scope. */
export async function payAccess(perm: Perm = "payroll.run") {
  const { u, actor } = await requirePerm(perm);
  return payAccessFor(u, actor, perm);
}

/** Company-wide only (locking a month, company settings): branch HR can't change other branches' months. */
export function assertCompanyWide(p: PayAccess, what: string) {
  if (!p.all) throw new HttpError(403, `${what} is for company-wide payroll staff`);
}

/** 404 unless the payslip's employee is within reach (ids can't be probed). */
export function assertSlipInReach(p: PayAccess, s: A) {
  if (!s || !p.has(s.uid)) throw new HttpError(404, "Payslip not found");
}

export { requireMfa };
