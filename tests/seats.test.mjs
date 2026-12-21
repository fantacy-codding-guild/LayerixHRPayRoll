// Phase 7.6: who is a billable seat in a month. Server-side, from the records.
import { test } from "node:test";
import assert from "node:assert/strict";
import { countsAsSeat, seatRange } from "../src/lib/seats.ts";

const E = (o = {}) => ({ role: "emp", doj: "2025-01-10", exited: false, ...o });

test("month range follows the real month length (leap February)", () => {
  assert.deepEqual([seatRange("2028-02").first, seatRange("2028-02").last], ["2028-02-01", "2028-02-29"]);
  assert.equal(seatRange("2027-02").last, "2027-02-28");
});

test("on the books any day of the month = one seat", () => {
  assert.equal(countsAsSeat(E(), "2026-12"), true);
  assert.equal(countsAsSeat(E({ doj: "2026-12-31" }), "2026-12"), true, "joined on the last day");
  assert.equal(countsAsSeat(E({ doj: "2027-01-01" }), "2026-12"), false, "joins next month");
  assert.equal(countsAsSeat(E({ doj: "" }), "2026-12"), true, "no joining date: counted");
});

test("leavers count in the month they leave, not after", () => {
  assert.equal(countsAsSeat(E({ exited: true, lwd: "2026-12-01" }), "2026-12"), true);
  assert.equal(countsAsSeat(E({ exited: true, lwd: "2026-11-30" }), "2026-12"), false);
  assert.equal(countsAsSeat(E({ exited: true }), "2026-12"), true, "left with no date: still counted");
});

test("deleting someone mid-month doesn't remove the seat for that month (IST)", () => {
  assert.equal(countsAsSeat(E({ deletedAt: new Date("2026-12-15T10:00:00Z") }), "2026-12"), true);
  assert.equal(countsAsSeat(E({ deletedAt: new Date("2026-11-30T17:00:00Z") }), "2026-12"), false, "22:30 IST on 30 Nov");
  assert.equal(countsAsSeat(E({ deletedAt: new Date("2026-11-30T19:00:00Z") }), "2026-12"), true, "00:30 IST on 1 Dec");
});

test("admin accounts are not seats", () => {
  for (const role of ["hr", "fin", "md"]) assert.equal(countsAsSeat(E({ role }), "2026-12"), false);
});
