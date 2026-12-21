// Itemised expenses (Phase 3). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CATEGORIES, computeLine, lineProblem, needsReceipt, flagsFor, applyReview, claimed, approvedTotal } from "../src/lib/expenses.ts";

const cat = (key) => DEFAULT_CATEGORIES.find((c) => c.key === key);

test("bike amount is computed from km x rate; a sent amount is ignored", () => {
  assert.deepEqual(computeLine(cat("bike"), { date: "2026-12-01", km: 42, amount: 99999 }), { amount: 210, rate: 5 });
  assert.match(computeLine(cat("bike"), { date: "2026-12-01", km: 0 }).error, /distance/);
});

test("daily allowance depends on whether food was provided", () => {
  assert.equal(computeLine(cat("da"), { date: "2026-12-01", foodProvided: true, amount: 5000 }).amount, 300);
  assert.equal(computeLine(cat("da"), { date: "2026-12-01", foodProvided: false }).amount, 600);
});

test("actual-cost lines use the bill amount", () => {
  assert.equal(computeLine(cat("food"), { date: "2026-12-01", amount: 123.456 }).amount, 123.46);
  assert.match(computeLine(cat("food"), { date: "2026-12-01", amount: -5 }).error, /valid amount/);
});

test("field rules: route, material reason and item", () => {
  assert.match(lineProblem(cat("bike"), { date: "d", km: 5, from: "Pune" }), /from and to/);
  assert.match(lineProblem(cat("material"), { date: "d", amount: 100, item: "Cable", reason: "short" }), /10 characters/);
  assert.match(lineProblem(cat("material"), { date: "d", amount: 100, reason: "Crimping tool for site work" }), /item/);
  assert.equal(lineProblem(cat("material"), { date: "d", amount: 100, item: "Cable", reason: "Crimping tool for site work" }), null);
});

test("receipt rules: always, never, above a threshold", () => {
  assert.equal(needsReceipt(cat("material"), 1), true);
  assert.equal(needsReceipt(cat("bike"), 5000), false);
  assert.equal(needsReceipt(cat("food"), 200), false);
  assert.equal(needsReceipt(cat("food"), 201), true);
});

const ctx = (o = {}) => ({ weeklyOff: [0], holidays: ["2026-12-25"], leaveDates: new Set(), today: "2026-12-21", claimDays: 30, sameDayCatTotal: 0, monthCatTotal: 0, duplicateBill: false, hasReceipt: true, ...o });

test("flags for the approver", () => {
  assert.deepEqual(flagsFor(cat("food"), "2026-12-15", 300, ctx()), []);
  assert.deepEqual(flagsFor(cat("food"), "2026-12-15", 300, ctx({ sameDayCatTotal: 300 })), ["over_daily"], "500 a day limit");
  assert.deepEqual(flagsFor(cat("food"), "2026-12-20", 100, ctx()), ["weekend_holiday"], "Sunday");
  assert.deepEqual(flagsFor(cat("food"), "2026-12-25", 100, ctx()), ["weekend_holiday"], "holiday");
  assert.deepEqual(flagsFor(cat("food"), "2026-11-01", 100, ctx()), ["weekend_holiday", "late"], "Sunday 1 Nov, 50 days ago");
  assert.deepEqual(flagsFor(cat("food"), "2026-12-15", 300, ctx({ hasReceipt: false })), ["missing_receipt"]);
  assert.deepEqual(flagsFor(cat("food"), "2026-12-15", 100, ctx({ duplicateBill: true, leaveDates: new Set(["2026-12-15"]) })), ["duplicate", "on_leave"]);
  assert.deepEqual(flagsFor({ ...cat("other"), monthlyLimit: 1000 }, "2026-12-15", 300, ctx({ monthCatTotal: 800 })), ["over_monthly"]);
});

const L = () => [
  { id: "a", amount: 1000, apAmt: 1000, apSt: "pending" },
  { id: "b", amount: 500, apAmt: 500, apSt: "pending" },
  { id: "c", amount: 200, apAmt: 200, apSt: "pending" },
];

test("TL approves Rs 800 of a Rs 1,000 line (acceptance)", () => {
  const out = applyReview(L(), [{ id: "a", action: "reduce", amount: 800, note: "Only 800 has a bill" }]);
  assert.deepEqual(out.map((l) => [l.apAmt, l.apSt]), [[800, "reduced"], [500, "approved"], [200, "approved"]]);
  assert.equal(claimed(out), 1700);
  assert.equal(approvedTotal(out), 1500);
});

test("review rules: reasons required, only downward, rejection", () => {
  assert.throws(() => applyReview(L(), [{ id: "a", action: "reduce", amount: 800 }]), /reason/);
  assert.throws(() => applyReview(L(), [{ id: "a", action: "reduce", amount: 1200, note: "more" }]), /less than 1000/);
  assert.throws(() => applyReview(L(), [{ id: "zz", action: "approve" }]), /Unknown line/);
  assert.throws(() => applyReview(L(), [{ id: "a", action: "approve" }, { id: "a", action: "reject", note: "dup" }]), /once/);
  const rej = applyReview(L(), [{ id: "b", action: "reject", note: "Personal expense" }]);
  assert.deepEqual(rej.map((l) => l.apSt), ["approved", "rejected", "approved"]);
  assert.equal(approvedTotal(rej), 1200);
  assert.equal(applyReview(L(), [{ id: "c", action: "reduce", amount: 0, note: "No bill" }])[2].apSt, "rejected", "reducing to zero is a rejection");
});

test("a second approver sees the first reduction and can only lower it further", () => {
  const first = applyReview(L(), [{ id: "a", action: "reduce", amount: 800, note: "Partial bill" }]);
  assert.throws(() => applyReview(first, [{ id: "a", action: "reduce", amount: 900, note: "Restore" }]), /less than 800/);
  const second = applyReview(first, [{ id: "a", action: "reduce", amount: 700, note: "Policy cap" }]);
  assert.equal(second[0].apAmt, 700);
  assert.equal(applyReview(first, [])[0].apSt, "reduced", "approving without changes keeps the earlier reduction");
  assert.throws(() => applyReview(applyReview(L(), [{ id: "b", action: "reject", note: "x y z" }]), [{ id: "b", action: "reduce", amount: 100, note: "undo" }]), /rejected line/);
});
