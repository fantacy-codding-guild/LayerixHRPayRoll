// February and leap years: dates that don't exist are refused, payouts and settlements stay inside the month,
// pay is pro-rated on the month's real length, and 29 February anniversaries fall on 28 February in other years.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDate, isLeapYear, monthDays, fyOf, addMonths } from "../src/lib/dates.ts";
import { realDayZ, empZ } from "../src/lib/validate.ts";
import { dueFor, payoutDates } from "../src/lib/schedule.ts";
import { compute } from "../src/lib/payroll.ts";
import { periodsOf } from "../src/lib/periods.ts";
import { gratuity, serviceYears } from "../src/lib/statrates.ts";

test("leap years: every 4th year, not centuries, except every 400th", () => {
  assert.deepEqual([2024, 2026, 2028, 2100, 2000].map(isLeapYear), [true, false, true, false, true]);
  assert.deepEqual(["2026-02", "2028-02", "2100-02", "2000-02"].map((m) => monthDays(m).length), [28, 29, 28, 29]);
});

test("dates that don't exist are refused, not rolled into the next month", () => {
  assert.equal(isDate("2028-02-29"), true);
  for (const bad of ["2026-02-29", "2026-02-30", "2100-02-29", "2026-04-31", "2026-13-01", "2026-00-10"]) assert.equal(isDate(bad), false, bad);
  assert.equal(realDayZ().safeParse("2027-02-29").success, false);
  assert.match(realDayZ().safeParse("2027-02-29").error.issues[0].message, /leap year/);
  assert.equal(realDayZ().safeParse("2028-02-29").success, true);
  const emp = { name: "Asha", email: "asha@x.in", eid: "E1", doj: "2026-02-29" };
  assert.equal(empZ.safeParse(emp).success, false); // joining date
  assert.equal(empZ.safeParse({ ...emp, doj: "2028-02-29", dob: "1990-02-30" }).success, false); // birth date
  assert.equal(empZ.safeParse({ ...emp, doj: "2028-02-29", dob: "1992-02-29" }).success, true);
});

test("reimbursement payouts set for the 30th / 31st settle on February's last day, in February", () => {
  const reimb = { sources: ["reimbursement", "expense"], freq: "monthly", days: [15, 30] };
  assert.deepEqual(payoutDates(reimb, "2026-02-01", "2026-03-31"), ["2026-02-15", "2026-02-28", "2026-03-15", "2026-03-30"]);
  assert.deepEqual(payoutDates(reimb, "2028-02-01", "2028-02-29"), ["2028-02-15", "2028-02-29"]); // leap year: the 29th
  assert.deepEqual(payoutDates({ ...reimb, days: [29] }, "2026-02-01", "2026-02-28"), ["2026-02-28"]); // never 1 March
  assert.deepEqual(payoutDates({ ...reimb, days: [28, 29, 30, 31] }, "2026-02-01", "2026-02-28"), ["2026-02-28"]); // one payout, not four
});

test("settlement cut-off across the end of February", () => {
  const reimb = { sources: ["reimbursement"], freq: "monthly", days: [30], cutoffDays: 2 };
  assert.equal(dueFor(reimb, "2026-02-25"), "2026-02-28"); // in time for February's last-day payout
  assert.equal(dueFor(reimb, "2026-02-27"), "2026-03-30"); // too late: next month's
  assert.equal(dueFor(reimb, "2028-02-27"), "2028-02-29"); // leap year: one more day
  const weekly = { sources: ["expense"], freq: "weekly", weekday: 5 };
  assert.equal(dueFor(weekly, "2028-02-26"), "2028-03-03");
});

test("February pay is pro-rated on its real length", () => {
  const S = { basic: 28000, hra: 0, ta: 0, sp: 0, pf: false };
  assert.equal(compute(S, { m: "2026-02", wd: 28, lop: 0 }).basic, 28000);
  assert.equal(compute(S, { m: "2026-02", wd: 28, lop: 14 }).basic, 14000); // half of 28 days
  assert.equal(compute(S, { m: "2028-02", wd: 29, lop: 1 }).basic, Math.round(28000 * 28 / 29));
  assert.deepEqual(periodsOf("2028-02", "semi").map((p) => [p.pe, p.days]), [["2028-02-15", 15], ["2028-02-29", 14]]);
  assert.equal(periodsOf("2026-02", "weekly").reduce((a, p) => a + p.days, 0), 28);
});

test("29 February joiners: the anniversary is 28 February in other years", () => {
  assert.deepEqual(serviceYears("2024-02-29", "2029-02-28"), { years: 5, months: 0, counted: 5 });
  assert.equal(serviceYears("2024-02-29", "2029-02-27").years, 4);
  assert.equal(gratuity(26000, "2024-02-29", "2029-02-28").amt, 75000); // 5 years: eligible (15/26 x 26000 x 5)
  assert.equal(gratuity(26000, "2024-02-29", "2029-02-27").amt, 0);     // a day short
  assert.equal(serviceYears("2020-01-31", "2020-02-29").months, 1);     // month-end joiners: the month ends on the last day
  assert.equal(serviceYears("2020-01-31", "2020-03-31").months, 2);
});

test("February belongs to the financial year that started the April before", () => {
  assert.equal(fyOf("2027-02"), "2026-27");
  assert.equal(addMonths("2028-02", 1), "2028-03");
  assert.equal(addMonths("2028-01", 1), "2028-02");
});
