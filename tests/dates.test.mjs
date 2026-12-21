// Phase 9 date tests: India is UTC+5:30, so "today" turns over at 18:30 UTC, and the financial year turns over on
// 1 April (31 March is the last day of the old year).
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { todayIST, nowTimeIST, addDays, eachDay, monthDays, addMonths, monthsBetween, fyOf, fyStartMonth, dayOfWeek } from "../src/lib/dates.ts";

const at = (iso, fn) => { mock.timers.enable({ apis: ["Date"], now: new Date(iso) }); try { return fn(); } finally { mock.timers.reset(); } };

test("IST midnight: 18:29 UTC is still the same day, 18:30 UTC is the next day", () => {
  at("2027-03-31T18:29:59Z", () => { assert.equal(todayIST(), "2027-03-31"); assert.equal(nowTimeIST(), "23:59"); });
  at("2027-03-31T18:30:00Z", () => { assert.equal(todayIST(), "2027-04-01"); assert.equal(nowTimeIST(), "00:00"); });
  // early morning IST is still the previous day in UTC
  at("2027-01-01T00:15:00+05:30", () => assert.equal(todayIST(), "2027-01-01"));
});

test("31 March closes the financial year; 1 April opens the next", () => {
  assert.equal(fyOf("2027-03"), "2026-27");
  assert.equal(fyOf("2027-04"), "2027-28");
  assert.equal(fyStartMonth("2027-03"), "2026-04");
  assert.equal(fyStartMonth("2027-04"), "2027-04");
  assert.equal(fyOf("2099-12"), "2099-00"); // two-digit end year wraps
  at("2027-03-31T18:30:00Z", () => assert.equal(fyOf(todayIST().slice(0, 7)), "2027-28"));
});

test("day and month arithmetic across month, year and leap-day ends", () => {
  assert.equal(addDays("2027-03-31", 1), "2027-04-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(eachDay("2028-02-27", "2028-03-01").length, 4);
  assert.equal(monthDays("2027-03").at(-1), "2027-03-31");
  assert.equal(monthDays("2027-04").length, 30);
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(addMonths("2026-12", 3), "2027-03");
  assert.equal(monthsBetween("2026-04", "2027-03"), 11);
  assert.equal(dayOfWeek("2027-03-31"), 3); // a Wednesday
});

test("eachDay stops at 400 days even for a huge range", () => {
  assert.equal(eachDay("2020-01-01", "2030-01-01").length, 400);
});
