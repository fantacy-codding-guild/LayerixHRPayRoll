import { test } from "node:test";
import assert from "node:assert/strict";
import { claimLikeEarnings, isClaimLike, splitByPerson } from "../src/lib/separation.ts";

test("names that read like a claim are caught; real allowances are not", () => {
  for (const n of ["Travel reimbursement", "Reimbursements", "Re-imbursement", "Expense claim", "Expenses", "Phone bill", "Claim"]) assert.equal(isClaimLike(n), true, n);
  for (const n of ["Conveyance allowance", "Travel allowance", "Bonus", "Arrears", "Special allowance", "Billing incentive"]) assert.equal(isClaimLike(n), false, n);
});

test("only earnings count: a deduction named like a claim is fine", () => {
  assert.deepEqual(claimLikeEarnings([{ n: "Expense claim", t: "e" }, { n: "Excess claim recovered", t: "d" }, { n: "Bonus", t: "e" }]), ["Expense claim"]);
  assert.deepEqual(claimLikeEarnings(undefined), []);
});

test("salary and claims are totalled apart, paid apart from pending, cancelled nowhere", () => {
  const rows = [
    { uid: "a", who: "Alpha", source: "salary", status: "paid", amount: 40000 },
    { uid: "a", who: "Alpha", source: "salary", status: "approved", amount: 41000 },
    { uid: "a", who: "Alpha", source: "reimbursement", status: "paid", amount: 1200 },
    { uid: "a", who: "Alpha", source: "expense", status: "released", amount: 800 },
    { uid: "a", who: "Alpha", source: "loan", status: "held", amount: 3000 },
    { uid: "a", who: "Alpha", source: "salary", status: "cancelled", amount: 99999 },
    { uid: "b", who: "Beta", source: "expense", status: "batched", amount: 500 },
  ];
  const [a, b] = splitByPerson(rows);
  assert.deepEqual(a.salary, { pending: 41000, paid: 40000 });
  assert.deepEqual(a.claims, { pending: 3800, paid: 1200 });
  assert.deepEqual(b.salary, { pending: 0, paid: 0 });
  assert.deepEqual(b.claims, { pending: 500, paid: 0 });
  // every non-cancelled rupee lands in exactly one bucket
  const all = [a, b].reduce((s, p) => s + p.salary.pending + p.salary.paid + p.claims.pending + p.claims.paid, 0);
  assert.equal(all, rows.filter((r) => r.status !== "cancelled").reduce((s, r) => s + r.amount, 0));
});
