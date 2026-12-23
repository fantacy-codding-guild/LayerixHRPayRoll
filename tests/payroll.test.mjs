// Fixed expected payslips for compute() (payroll-rules: every change in payroll.ts / payservice.ts has one), plus the
// statutory helpers (statrates) and pay periods (periods). Whole rupees, as payslips store them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, emiForMonth, loanOutstanding } from "../src/lib/payroll.ts";
import { codeWages, gratuity, lwfFor, overtimePay, pfRates, serviceYears, statutoryBonus } from "../src/lib/statrates.ts";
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

// ---- Code on Social Security wages (s.2(88), from Dec 2025) and the Rs 25,000 PF ceiling (S.O. 5109(E), 17 Sep 2026) ----
const S40 = { basic: 12000, hra: 16000, ta: 12000, sp: 0, pf: true, esic: false }; // Rs 40,000, low basic

test("Code wages: allowances above half the pay are added back to basic (Rs 40,000 with Rs 12,000 basic)", () => {
  const c = compute(S40, { m: "2026-10", wd: 31, lop: 0, ceiling: true, wageRule: "code" });
  assert.deepEqual(pick(c, K), { pd: 31, basic: 12000, gross: 40000, pfW: 20000, pfE: 2400, pfR: 2400, adm: 120, edli: 0, esiE: 0, esiR: 0,
    lwfE: 0, lwfR: 0, otAmt: 0, net: 37600, ctc: 42520 });
  // before the Code: PF on basic only
  assert.deepEqual(pick(compute(S40, { m: "2025-06", wd: 30, lop: 0, ceiling: true, wageRule: "code" }), ["pfW", "pfE", "pfR", "net"]), { pfW: 12000, pfE: 1440, pfR: 1440, net: 38560 });
  // basic already half or more: nothing added
  assert.equal(compute({ ...S40, basic: 20000, hra: 8000, ta: 12000 }, { m: "2026-10", wd: 31, lop: 0, ceiling: false, wageRule: "code" }).pfW, 20000);
  // the approved salary sheet (the default): PF on Basic
  assert.deepEqual(pick(compute(S40, { m: "2026-10", wd: 31, lop: 0, ceiling: true }), ["pfW", "pfE", "net"]), { pfW: 12000, pfE: 1440, net: 38560 });
});

test("Code wages follow the earned (pro-rated) amounts: 3 days LOP", () => {
  const c = compute(S40, { m: "2026-11", wd: 30, lop: 3, ceiling: true, wageRule: "code" });
  assert.deepEqual(pick(c, ["basic", "gross", "pfW", "pfE", "net"]), { basic: 10800, gross: 36000, pfW: 18000, pfE: 2160, net: 33840 });
});

test("PF ceiling: Rs 15,000 to August 2026, split in September, Rs 25,000 from October", () => {
  const S = { basic: 30000, hra: 10000, ta: 0, sp: 0, pf: true, esic: false };
  const at = (m, extra = {}) => pick(compute(S, { m, wd: 30, lop: 0, ceiling: true, ...extra }), ["pfW", "pfE", "pfR", "adm", "edli"]);
  assert.deepEqual(at("2026-08"), { pfW: 15000, pfE: 1800, pfR: 1800, adm: 300, edli: 0 });
  assert.deepEqual(at("2026-09"), { pfW: 19667, pfE: 2360, pfR: 2360, adm: 300, edli: 0 });   // 16 days at 15,000 + 14 days at 25,000
  assert.deepEqual(at("2026-10"), { pfW: 25000, pfE: 3000, pfR: 3000, adm: 300, edli: 0 });
  assert.deepEqual(at("2026-10", { epfo: true }), { pfW: 25000, pfE: 3000, pfR: 3000, adm: 125, edli: 125 });
  assert.equal(compute(S, { m: "2026-10", wd: 31, lop: 0, ceiling: false }).pfE, 3600);       // no ceiling: 12% of Rs 30,000
  assert.deepEqual([pfRates("2026-09").wageCeiling, pfRates("2026-09").edliCeiling, pfRates("2026-10").wageCeiling, pfRates("2026-08").wageCeiling], [19667, 19667, 25000, 15000]);
});

test("pay periods: the Rs 25,000 ceiling is shared across the month's periods", () => {
  const c = compute({ basic: 20000, hra: 0, ta: 0, sp: 0, pf: true }, { m: "2026-11", wd: 15, lop: 0, ceiling: true, pfUsed: 20000 });
  assert.deepEqual(pick(c, ["pfW", "pfE"]), { pfW: 5000, pfE: 600 });
});

test("special allowance as wages: company setting pfSp", () => {
  const S = { basic: 10000, hra: 4000, ta: 1000, sp: 15000, pf: true, esic: false }; // Rs 30,000
  assert.deepEqual(pick(compute(S, { m: "2026-10", wd: 31, lop: 0, ceiling: true, wageRule: "code" }), ["pfW", "pfE"]), { pfW: 15000, pfE: 1800 }); // half of pay
  assert.deepEqual(pick(compute(S, { m: "2026-10", wd: 31, lop: 0, ceiling: true, spWage: true }), ["pfW", "pfE"]), { pfW: 25000, pfE: 3000 });
  assert.equal(codeWages(S, "2025-06", true), 25000);  // before the Code the setting still counts special allowance
  assert.equal(codeWages(S, "2025-06"), 10000);
});

test("gratuity on Code wages: Rs 20,000 instead of Rs 12,000 basic, 5 years", () => {
  const w = codeWages(S40, "2026-01");
  assert.equal(w, 20000);
  assert.equal(gratuity(w, "2021-01-01", "2026-01-01").amt, 57692);     // 15/26 x 20,000 x 5
  assert.equal(gratuity(12000, "2021-01-01", "2026-01-01").amt, 34615); // the old figure, on basic
});

test("loan EMI: the last month takes the rest, never more than is owed, never negative", () => {
  const loan = (d) => ({ st: "paid", d: { amt: 10000, months: 3, emi: 3334, start: "2026-06", ...d } });
  const months = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09"], all = (l) => months.map((m) => emiForMonth(l, m));
  assert.deepEqual(all(loan()), [0, 3334, 3334, 3332, 0]);
  assert.equal(loanOutstanding(loan(), "2026-07"), 3332);
  assert.deepEqual(all(loan({ emi: 6000 })), [0, 6000, 4000, 0, 0]); // recovered early
  assert.deepEqual(all(loan({ emi: -50000 })), [0, 3334, 3334, 3332, 0]); // a bad EMI is worked out again
  assert.deepEqual(all(loan({ amt: -10000, emi: undefined })), [0, 0, 0, 0, 0]);
  // fixed payslip: Rs 30,000 a month with this loan's EMI
  const c = compute(S30, { m: "2026-08", wd: 30, lop: 0, ceiling: true, ptax: 200, emi: emiForMonth(loan({ emi: -50000 }), "2026-08") });
  assert.deepEqual([c.gross, c.pfE, c.net], [30000, 1800, 24668]); // 30000 - 1800 - 200 - 3332
});
