// State professional tax (Phase 5). Run: npm test
// Expected amounts are the worked examples of the client's FY 2026-27 PT guide.  // CA-CONFIRM
import { test } from "node:test";
import assert from "node:assert/strict";
import { ptFor, stateOf, PT_STATES } from "../src/lib/ptrules.ts";

const FY = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];

/** Run months in order like payroll does, each month seeing the earlier slips. Returns [month, amt][]. */
function run(state, gross, { months = FY, gender, itPayer, lastMonth } = {}) {
  const prior = [];
  return months.map((m) => {
    const g = typeof gross === "function" ? gross(m) : gross;
    const st = typeof state === "function" ? state(m) : state;
    const r = ptFor({ state: st, m, gross: g, gender, itPayer, prior: [...prior], last: m === lastMonth });
    prior.push({ m, gross: g, ptax: r.amt, state: r.state });
    return [m, r.amt];
  });
}
const total = (rows) => rows.reduce((a, [, x]) => a + x, 0);
const at = (rows, m) => rows.find(([x]) => x === m)[1];

test("Example A, Karnataka Rs 40,000 a month: Rs 200 a month, Rs 300 in February, Rs 2,500 a year", () => {
  const r = run("Karnataka", 40000);
  assert.equal(at(r, "2027-02"), 300);
  assert.equal(at(r, "2026-04"), 200);
  assert.equal(total(r), 2500);
  assert.equal(total(run("KA", 24999)), 0);
});

test("Karnataka joiner in October pays Rs 1,300; someone leaving in January never pays the February Rs 300", () => {
  assert.equal(total(run("KA", 40000, { months: FY.slice(6) })), 1300);
  assert.equal(total(run("KA", 40000, { months: FY.slice(0, 10) })), 2000);
});

test("Example B, Maharashtra Rs 22,000: a man pays Rs 2,500, a woman nothing (exempt up to Rs 25,000)", () => {
  assert.equal(total(run("Maharashtra", 22000, { gender: "m" })), 2500);
  assert.equal(total(run("Maharashtra", 22000, { gender: "f" })), 0);
  assert.equal(total(run("MH", 30000, { gender: "f" })), 2500);
  assert.equal(at(run("MH", 9000), "2026-05"), 175);
});

test("Example C, West Bengal Rs 1,20,000: old slab Apr-Sep, new from October, Rs 2,448 for the year", () => {
  const r = run("West Bengal", 120000);
  assert.equal(at(r, "2026-09"), 200);
  assert.equal(at(r, "2026-10"), 208);
  assert.equal(total(r), 2448);
});

test("Tamil Nadu: slabs are on HALF-YEAR income, so Rs 50,000 a month (Rs 3,00,000 a half-year) pays Rs 1,250 a half", () => {
  // The guide's Example D reads Rs 50,000 a month against the half-year slab (Rs 930); the table says the slabs are half-yearly.
  const r = run("Tamil Nadu", 50000);
  assert.deepEqual(r.slice(0, 6).map(([, x]) => x), [208, 208, 208, 208, 208, 210]);
  assert.equal(total(r), 2500);
  assert.equal(total(run("TN", 3000)), 0);           // Rs 18,000 a half-year: nil
  assert.equal(total(run("TN", 6000)), 850);         // Rs 36,000 a half-year: Rs 425 a half
});

test("Madhya Pradesh: Rs 2,500 collected as Rs 208 x 11 + Rs 212; Rs 2,000 as Rs 166 x 11 + Rs 174", () => {
  const r = run("Madhya Pradesh", 40000);
  assert.deepEqual(r.map(([, x]) => x), [...Array(11).fill(208), 212]);
  const r2 = run("MP", 30000); // Rs 3,60,000 a year
  assert.deepEqual(r2.map(([, x]) => x), [...Array(11).fill(166), 174]);
});

test("annual states settle in the leaving month on the actual pay; a pay rise mid-year is trued up", () => {
  const r = run("Bihar", 50000, { months: FY.slice(0, 4), lastMonth: "2026-07" }); // Rs 2,00,000 actually earned: nil
  assert.deepEqual(r.map(([, x]) => x), [166, 166, 166, 0]); // nothing more; the Rs 498 already taken is flagged, not refunded
  const prior = r.slice(0, 3).map(([m, x]) => ({ m, gross: 50000, ptax: x, state: "BR" }));
  const leave = ptFor({ state: "Bihar", m: "2026-07", gross: 50000, prior, last: true });
  assert.equal(leave.over, 498);
  assert.match(leave.warn, /Rs 498 more PT/);
  const rise = run("BR", (m) => (m < "2026-10" ? 30000 : 60000)); // Rs 5,40,000: Rs 2,000
  assert.equal(total(rise), 2000);
});

test("never more than Rs 2,500 in a year, even after moving from Karnataka to Maharashtra", () => {
  const r = run((m) => (m < "2026-10" ? "KA" : "MH"), 40000);
  assert.equal(total(r), 2500);
});

test("states without PT, unknown or missing states, and states whose slabs aren't loaded", () => {
  assert.equal(total(run("Odisha", 90000)), 0);
  assert.equal(total(run("Delhi", 90000)), 0);
  assert.equal(ptFor({ state: "", m: "2026-05", gross: 40000, prior: [] }).warn, "Branch has no state: professional tax not worked out");
  assert.match(ptFor({ state: "Atlantis", m: "2026-05", gross: 40000, prior: [] }).warn, /not recognised/);
  const sk = ptFor({ state: "Sikkim", m: "2026-05", gross: 40000, prior: [] });
  assert.equal(sk.amt, 0);
  assert.match(sk.warn, /by hand/);
});

test("Punjab: only income-tax payers pay Rs 200 a month", () => {
  assert.equal(total(run("Punjab", 90000, { itPayer: true })), 2400);
  assert.equal(total(run("Punjab", 90000, { itPayer: false })), 0);
});

test("state names and codes as people type them", () => {
  for (const [typed, code] of [["KA", "KA"], [" karnataka ", "KA"], ["Tamil Nadu", "TN"], ["tamilnadu", "TN"], ["Jammu & Kashmir", "JK"], ["Orissa", "OD"], ["NCT of Delhi", "DL"], ["telangana", "TS"]])
    assert.equal(stateOf(typed)?.code, code, typed);
  assert.equal(new Set(PT_STATES.map((s) => s.code)).size, PT_STATES.length);
});
