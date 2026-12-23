// Which past working days HR can mark for someone who didn't. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { missedDays } from "../src/lib/attendance.ts";

// November 2026 starts on a Sunday
const base = { weeklyOff: [0], holidays: ["2026-11-06"], att: [{ d: "2026-11-04", s: "P" }], leaves: [], today: "2026-11-12", doj: "2026-11-03" };

test("missed days: only past working days with nothing recorded, from the joining date on", () => {
  assert.deepEqual(missedDays("2026-11", base), ["2026-11-03", "2026-11-05", "2026-11-07", "2026-11-09", "2026-11-10", "2026-11-11"]);
});

test("missed days: leave is left out, full or half day", () => {
  const leaves = [{ from: "2026-11-09", to: "2026-11-10" }, { from: "2026-11-11", to: "2026-11-11", half: "am" }];
  assert.deepEqual(missedDays("2026-11", { ...base, leaves }), ["2026-11-03", "2026-11-05", "2026-11-07"]);
});

test("missed days: nothing after the last working day, and nothing in a month to come", () => {
  assert.deepEqual(missedDays("2026-11", { ...base, lwd: "2026-11-05" }), ["2026-11-03", "2026-11-05"]);
  assert.deepEqual(missedDays("2026-12", base), []);
});

test("missed days: a day marked absent is marked, so it isn't offered", () => {
  assert.ok(!missedDays("2026-11", { ...base, att: [{ d: "2026-11-05", s: "A" }] }).includes("2026-11-05"));
});
