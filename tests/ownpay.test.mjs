// The "nobody changes their own pay or bank details" rule, shared by the employee page, the import and the restore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OWN_PAY, changesPay, ownHistory } from "../src/lib/ownpay.ts";

const now = { basic: 20000, hra: 0, bank: "HDFC Bank", acc: "50100123456789", ifsc: "HDFC0001234", extras: [{ k: "food", a: 500 }], desig: "HR" };

test("every pay and bank field counts as a change", () => {
  const next = { basic: 20001, hra: 1, ta: 1, sp: 1, extras: [{ k: "food", a: 501 }], pf: false, esic: true, payFreq: "weekly", bank: "Other", acc: "1", ifsc: "X" };
  assert.deepEqual(Object.keys(next).sort(), [...OWN_PAY].sort(), "this list covers the whole rule");
  for (const [k, v] of Object.entries(next)) assert.equal(changesPay(now, { [k]: v }), true, k);
  assert.equal(changesPay(now, { acc: "" }), true, "clearing a bank account is a change");
  assert.equal(changesPay(now, { extras: [] }), true);
});

test("saving other details, or the same values in another form, is not", () => {
  assert.equal(changesPay(now, { desig: "HR Lead", phone: "9876543210" }), false);
  assert.equal(changesPay(now, { basic: "20000", hra: "", ta: 0, sp: undefined, payFreq: "", extras: [{ k: "food", a: "500" }] }), false);
  assert.equal(changesPay({}, { basic: 0, extras: [], bank: "" }), false);
  assert.equal(changesPay({}, { pf: true, esic: false, payFreq: "monthly" }), false, "the same as not set");
  assert.equal(changesPay({ pf: false, esic: true, payFreq: "weekly" }, { pf: false, esic: true, payFreq: "weekly" }), false);
});

test("PF and ESIC switches count both ways", () => {
  assert.equal(changesPay({ pf: false }, { pf: true }), true);
  assert.equal(changesPay({ esic: true }, { esic: false }), true);
  assert.equal(changesPay({ esic: true }, { desig: "HR" }), false);
});

test("a backup only adds settled history about the person restoring it", () => {
  assert.equal(ownHistory("payslips", { paid: true }), true);
  for (const paid of [false, undefined]) assert.equal(ownHistory("payslips", { pub: true, paid }), false);
  for (const st of ["rejected", "cancelled", "paid", "closed", "open", "answered"]) assert.equal(ownHistory("reqs", { st }), true, st);
  for (const st of ["approved", "pending", undefined, "anything"]) assert.equal(ownHistory("reqs", { st }), false, String(st));
  assert.equal(ownHistory("fnfs", { st: "paid" }), false);
  assert.equal(ownHistory("userroles", {}), false);
  const rev = { why: "Yearly", arr: [{ m: "2026-11", a: 5000 }], arrTotal: 5000, paidIn: "2026-12" };
  assert.equal(ownHistory("salaryrevs", rev), true);
  assert.deepEqual([rev.arr, rev.arrTotal, /Yearly.*5000.*not carried over/.test(rev.why)], [[], 0, true]);
  const again = rev.why;
  ownHistory("salaryrevs", rev);
  assert.equal(rev.why, again, "a retried restore doesn't repeat the note");
});
