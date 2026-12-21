// Fixed expected payslips for compute() (payroll-rules: every change in payroll.ts / payservice.ts has one), plus the
// statutory helpers (statrates) and pay periods (periods). Whole rupees, as payslips store them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute } from "../src/lib/payroll.ts";
import { gratuity, lwfFor, overtimePay, serviceYears, statutoryBonus } from "../src/lib/statrates.ts";
import { mergeMonth, periodLabel, periodsOf } from "../src/lib/periods.ts";

const S30 = { basic: 20000, hra: 8000, ta: 1600, sp: 400, pf: true, esic: false }; // Rs 30,000 a month
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));
const K = ["pd", "basic", "gross", "pfW", "pfE", "pfR", "adm", "edli", "esiE", "esiR", "lwfE", "lwfR", "otAmt", "net", "ctc"];

test("full month, PF ceiling, old admin charge (1% of basic), no EDLI line", () => {
  const c = compute(S30, { m: "2026-06", wd: 30, lop: 0, ceiling: true, ptax: 200 });
  assert.deepEqual(pick(c, K), { pd: 30, basic: 20000, gross: 30000, pfW: 15000, pfE: 1800, pfR: 1800, adm: 200, edli: 0, esiE: 0, esiR: 0,
    lwfE: 0, lwfR: 0, otAmt: 0, net: 28000, ctc: 32000 });
});

test("EPFO option: admin 0.5% and EDLI 0.5% of PF wages; LWF on net and CTC", () => {
  const c = compute(S30, { m: "2026-06", wd: 30, lop: 0, ceiling: true, epfo: true, ptax: 200, lwfE: 12, lwfR: 36 });
  assert.deepEqual(pick(c, K), { pd: 30, basic: 20000, gross: 30000, pfW: 15000, pfE: 1800, pfR: 1800, adm: 75, edli: 75, esiE: 0, esiR: 0,
    lwfE: 12, lwfR: 36, otAmt: 0, net: 27988, ctc: 31986 });
});

test("overtime: 4 hours at twice gross/26/8, on top of gross, not pro-rated by LOP", () => {
  const c = compute(S30, { m: "2026-06", wd: 30, lop: 3, ceiling: true, otHrs: 4 });
  assert.equal(c.otAmt, 1154);          // 30000 / 208 x 2 x 4 = 1153.85
  assert.equal(c.basic, 18000);         // 27 of 30 days
  assert.equal(c.gross, 27000 + 1154);
  assert.equal(overtimePay(30000, 0), 0);
});

test("ESIC: on up to Rs 21,000; off above; stays on for the contribution period once deducted", () => {
  const S18 = { basic: 12000, hra: 4000, ta: 1600, sp: 400, pf: false, esic: true };
  const a = compute(S18, { m: "2026-06", wd: 30, lop: 0 });
  assert.deepEqual([a.esiE, a.esiR, a.pfE, a.net], [135, 585, 0, 17865]);
  const S22 = { ...S18, basic: 16000 };
  assert.equal(compute(S22, { m: "2026-07", wd: 31, lop: 0 }).esiE, 0);
  assert.deepEqual(pick(compute(S22, { m: "2026-07", wd: 31, lop: 0, esiCont: true }), ["gross", "esiE", "esiR"]), { gross: 22000, esiE: 165, esiR: 715 });
});

test("pay periods: PF ceiling and ESIC limit are per calendar month", () => {
  // twice a month, June 2026: each half pays 15/30 of the month
  const p1 = compute(S30, { m: "2026-06", wd: 30, lop: 15, ceiling: true });
  const p2 = compute(S30, { m: "2026-06", wd: 30, lop: 15, ceiling: true, pfUsed: p1.pfW });
  assert.deepEqual([p1.basic, p1.pfW, p1.pfE, p2.pfW, p2.pfE], [10000, 10000, 1200, 5000, 600]); // 1,800 for the month, as monthly
  assert.equal(compute(S30, { m: "2026-06", wd: 30, lop: 15, ceiling: true, pfUsed: 15000 }).pfE, 0);
  const S24 = { basic: 16000, hra: 6000, ta: 1600, sp: 400, pf: false, esic: true }; // Rs 24,000 a month, Rs 12,000 a half
  assert.equal(compute(S24, { m: "2026-06", wd: 30, lop: 15 }).esiE, 90);                         // looked at alone: covered
  assert.equal(compute(S24, { m: "2026-06", wd: 30, lop: 15, esiMonthGross: 24000 }).esiE, 0);   // the month is over the limit
});

test("periodsOf: monthly, twice a month, weekly Monday-Sunday cut at the month's edges", () => {
  assert.deepEqual(periodsOf("2026-06").map((p) => [p.ps, p.pe]), [["2026-06-01", "2026-06-30"]]);
  assert.deepEqual(periodsOf("2026-02", "semi").map((p) => [p.ps, p.pe, p.days]), [["2026-02-01", "2026-02-15", 15], ["2026-02-16", "2026-02-28", 13]]);
  const w = periodsOf("2026-06", "weekly"); // 1 June 2026 is a Monday
  assert.deepEqual(w.map((p) => `${p.ps.slice(8)}-${p.pe.slice(8)}`), ["01-07", "08-14", "15-21", "22-28", "29-30"]);
  assert.deepEqual([w[4].last, w[0].last, w[0].of], [true, false, 5]);
  const j = periodsOf("2026-07", "weekly"); // 1 July 2026 is a Wednesday: a short first week
  assert.deepEqual([j[0].ps, j[0].pe, j.at(-1).pe, j.reduce((a, p) => a + p.days, 0)], ["2026-07-01", "2026-07-05", "2026-07-31", 31]);
  assert.equal(periodLabel(w[1], "2026-06"), "8-14");
  assert.equal(periodLabel({ ps: "2026-06-01", pe: "2026-06-30" }, "2026-06"), "");
});

test("mergeMonth: one row per person a month for statutory returns", () => {
  const a = { uid: "u1", m: "2026-06", ps: "2026-06-01", wd: 30, pd: 15, basic: 10000, gross: 15000, pfE: 1200, net: 13800, pub: true };
  const b = { uid: "u1", m: "2026-06", ps: "2026-06-16", wd: 30, pd: 14, basic: 9333, gross: 14000, pfE: 600, ptax: 200, net: 13200, pub: false, ptState: "KA" };
  const c = { uid: "u2", m: "2026-06", wd: 30, pd: 30, lop: 0, basic: 20000 };
  const [x, y] = mergeMonth([b, c, a]);
  assert.deepEqual(pick(x, ["pd", "lop", "basic", "gross", "pfE", "ptax", "net", "pub", "ptState", "periods", "ps"]),
    { pd: 29, lop: 1, basic: 19333, gross: 29000, pfE: 1800, ptax: 200, net: 27000, pub: false, ptState: "KA", periods: 2, ps: undefined });
  assert.equal(y, c); // monthly slips pass through untouched
});

test("gratuity: 15/26 x basic x years, a part year over 6 months counts, 5 years minimum", () => {
  assert.deepEqual(serviceYears("2020-01-01", "2026-06-30"), { years: 6, months: 5, counted: 6 });
  assert.equal(gratuity(30000, "2020-01-01", "2026-06-30").amt, 103846);
  assert.equal(gratuity(30000, "2020-01-01", "2026-08-15").amt, 121154); // 6 years 7 months -> 7
  assert.equal(gratuity(30000, "2022-01-01", "2026-06-30").amt, 0);
  assert.equal(gratuity(30000, "2022-01-01", "2026-06-30", { death: true }).amt, 69231); // 4 years 5 months -> 4
  assert.equal(gratuity(900000, "1990-01-01", "2026-06-30").amt, 2000000); // capped
});

test("statutory bonus: 8.33% of wage up to Rs 7,000 a month, wage limit Rs 21,000, 30 days", () => {
  const yr = (wage) => Array.from({ length: 12 }, (_, i) => ({ m: `2026-${String(i + 1).padStart(2, "0")}`, wage, days: 26 }));
  assert.equal(statutoryBonus(yr(18000), 8.33).amt, 6997);
  assert.equal(statutoryBonus(yr(18000), 8.33, 12000).amt, 11995); // minimum wage above Rs 7,000 is used
  assert.equal(statutoryBonus(yr(25000), 8.33).amt, 0);
  assert.equal(statutoryBonus([{ m: "2026-03", wage: 10000, days: 20 }], 8.33).amt, 0);
  assert.equal(statutoryBonus(yr(5000), 40).amt, 12000); // pct held at 20%
});

test("LWF: only in the state's months; slabs; Haryana 0.2% capped with employer twice", () => {
  assert.deepEqual(pick(lwfFor({ state: "Karnataka", m: "2026-12", gross: 30000 }), ["emp", "er", "state"]), { emp: 50, er: 100, state: "KA" });
  assert.equal(lwfFor({ state: "Karnataka", m: "2026-06", gross: 30000 }).emp, 0);
  assert.deepEqual(pick(lwfFor({ state: "MH", m: "2026-06", gross: 2500 }), ["emp", "er"]), { emp: 6, er: 18 });
  assert.deepEqual(pick(lwfFor({ state: "MH", m: "2026-12", gross: 30000 }), ["emp", "er"]), { emp: 12, er: 36 });
  assert.deepEqual(pick(lwfFor({ state: "Haryana", m: "2026-05", gross: 30000 }), ["emp", "er"]), { emp: 31, er: 62 });
  assert.deepEqual(pick(lwfFor({ state: "Haryana", m: "2026-05", gross: 10000 }), ["emp", "er"]), { emp: 20, er: 40 });
  assert.ok(lwfFor({ state: "Delhi", m: "2026-06", gross: 30000 }).warn);
  assert.equal(lwfFor({ state: "", m: "2026-06", gross: 30000 }).emp, 0);
});
