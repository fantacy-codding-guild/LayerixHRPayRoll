/**
 * Salary and claims are paid separately, and nothing is paid twice.
 * - Reimbursements, expense claims and loans are paid through the payables ledger, never inside a payslip.
 *   So a payslip earning (or a company pay component) that is named like a claim is refused: it would pay the claim again.
 * - Totals keep four buckets apart per person: salary pending, salary paid, claims pending, claims paid.
 *   Pending = approved, on hold, or in a batch not yet settled. Cancelled rows count nowhere.
 */

const CLAIM_LIKE = /\b(re-?imburs\w*|expenses?|claims?|bills?)\b/i;

/** True if a pay component's name reads like a claim (for example "Travel reimbursement", "Expense claim", "Phone bill"). */
export const isClaimLike = (name: string) => CLAIM_LIKE.test(name);

/** Earning lines on a payslip that look like claims. Deductions are fine (for example "Excess claim recovered"). */
export const claimLikeEarnings = (ex: { n: string; t: string }[] = []) => ex.filter((x) => x.t === "e" && isClaimLike(x.n)).map((x) => x.n);

export const claimInSalaryMsg = (names: string[]) =>
  `"${names.join('", "')}" looks like a reimbursement or claim. Claims are paid separately through Payments, never inside salary, so they can't be paid twice. Remove it from the payslip, or rename it if it is a real allowance (for example "Conveyance allowance").`;

const PENDING = new Set(["approved", "held", "batched", "released"]);
export type Split = { pending: number; paid: number };
export type PersonSplit = { uid: string; who?: string; eid?: string; salary: Split; claims: Split };

/** Per-person totals with salary and claims kept apart. Amounts are added as stored (whole rupees today). */
export function splitByPerson(rows: { uid: string; who?: string; eid?: string; source: string; status: string; amount: number }[]): PersonSplit[] {
  const out = new Map<string, PersonSplit>();
  for (const r of rows) {
    const bucket = r.status === "paid" ? "paid" : PENDING.has(r.status) ? "pending" : null;
    if (!bucket) continue;
    const p = out.get(r.uid) ?? { uid: r.uid, who: r.who, eid: r.eid, salary: { pending: 0, paid: 0 }, claims: { pending: 0, paid: 0 } };
    (r.source === "salary" ? p.salary : p.claims)[bucket] += r.amount;
    out.set(r.uid, p);
  }
  return [...out.values()].sort((a, b) => (a.who ?? "").localeCompare(b.who ?? ""));
}
