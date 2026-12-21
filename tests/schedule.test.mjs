// Payout calendar (Phase 4b). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { describe as say, dueFor, nextPayout, payoutDates, pickSchedule, reminderFor } from "../src/lib/schedule.ts";

const claims = { sources: ["expense", "reimbursement", "loan"], freq: "monthly", days: [5, 20], time: "10:00", cutoffDays: 2, remindDays: 3 };
const salary = { sources: ["salary"], freq: "monthly", days: [1], time: "10:00", cutoffDays: 0, remindDays: 3 };

test("monthly on the 5th and 20th; on the 1st", () => {
  assert.deepEqual(payoutDates(claims, "2027-01-01", "2027-02-28"), ["2027-01-05", "2027-01-20", "2027-02-05", "2027-02-20"]);
  assert.deepEqual(payoutDates(salary, "2027-01-02", "2027-03-31"), ["2027-02-01", "2027-03-01"]);
});

test("day 31 means the last day, in every month", () => {
  const s = { sources: ["salary"], freq: "monthly", days: [31] };
  assert.deepEqual(payoutDates(s, "2027-02-01", "2027-04-30"), ["2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(payoutDates({ ...s, days: [30, 31] }, "2028-02-01", "2028-02-29"), ["2028-02-29"]); // leap year, no duplicate
});

test("weekly and every 14 days", () => {
  assert.deepEqual(payoutDates({ sources: ["salary"], freq: "weekly", weekday: 5 }, "2027-01-01", "2027-01-31"), ["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"]);
  const f = { sources: ["salary"], freq: "fortnightly", anchor: "2027-01-04" };
  assert.deepEqual(payoutDates(f, "2027-01-10", "2027-02-20"), ["2027-01-18", "2027-02-01", "2027-02-15"]);
  assert.equal(nextPayout(f, "2026-12-01"), "2027-01-04"); // before the anchor: the anchor itself
});

test("cut-off: approved too close to a payout waits for the next one", () => {
  assert.equal(dueFor(claims, "2027-01-02"), "2027-01-05"); // 3 days before: in time
  assert.equal(dueFor(claims, "2027-01-03"), "2027-01-05"); // exactly 2 days before: in time
  assert.equal(dueFor(claims, "2027-01-04"), "2027-01-20"); // 1 day before: next payout
  assert.equal(dueFor(claims, "2027-01-25"), "2027-02-05");
});

test("most specific schedule wins: people > department > branch > everyone", () => {
  const all = { ...claims, _id: "all", scope: "all" };
  const br = { ...claims, _id: "br", scope: "branch", scopeIds: ["Pune"] };
  const dp = { ...claims, _id: "dp", scope: "dept", scopeIds: ["d1"] };
  const pp = { ...claims, _id: "pp", scope: "people", scopeIds: ["u9"] };
  const list = [all, br, dp, pp];
  assert.equal(pickSchedule(list, { _id: "u1", branch: "Delhi" }, "expense")._id, "all");
  assert.equal(pickSchedule(list, { _id: "u1", branch: "Pune" }, "expense")._id, "br");
  assert.equal(pickSchedule(list, { _id: "u1", branch: "Pune", deptId: "d1" }, "expense")._id, "dp");
  assert.equal(pickSchedule(list, { _id: "u9", branch: "Pune", deptId: "d1" }, "expense")._id, "pp");
  assert.equal(pickSchedule(list, { _id: "u1" }, "salary"), null); // no salary schedule in this list
  assert.equal(pickSchedule([{ ...all, active: false }], { _id: "u1" }, "expense"), null);
});

test("reminder: N days before at the set time, until the payout day, once", () => {
  assert.equal(reminderFor(claims, "2027-01-01", "12:00"), null); // 4 days before
  assert.equal(reminderFor(claims, "2027-01-02", "09:59"), null); // reminder day, before 10:00
  assert.equal(reminderFor(claims, "2027-01-02", "10:00"), "2027-01-05");
  assert.equal(reminderFor(claims, "2027-01-04", "08:00"), "2027-01-05"); // a missed run still sends it
  assert.equal(reminderFor(claims, "2027-01-04", "12:00", ["2027-01-05"]), null); // already sent
});

test("plain-words description", () => {
  assert.equal(say(claims), "Monthly on the 5th and 20th at 10:00");
  assert.equal(say(salary), "Monthly on the 1st at 10:00");
  assert.equal(say({ freq: "weekly", weekday: 5, sources: [] }), "Every Friday");
});
