// The salary structure and CTC against the figures they were approved with: the five columns of Layerix's own salary
// calculation sheet (basic 40%, HRA 40% of basic, travel 22%, special the rest) and two salary breakups.
import { test } from "node:test";
import assert from "node:assert/strict";
import { breakup, esiDue, fillFromGross, grossFor, payRules, splitGross } from "../src/lib/salary.ts";
import { compute, coOpts } from "../src/lib/payroll.ts";

const M = "2026-12"; // PF limit Rs 25,000
const R = payRules({}); // the defaults are the approved sheet
const at = (gross, co = {}, o = {}) => { const r = payRules(co), s = { ...splitGross(gross, r.split), pf: true }; return breakup({ ...s, esic: esiDue(s, r, o.m ?? M) }, r, { m: M, ...o }); };
const pick = (b, ks) => Object.fromEntries(ks.map((k) => [k, b[k]]));

test("approved sheet: Rs 18,000 to Rs 37,060, split, PF, ESIC, take-home and CTC", () => {
  const rows = [
    // scale, basic, hra, travel, special, PF, ESI, net, employer PF, employer ESI, admin, CTC
    [18000, 7200, 2880, 3960, 3960, 864, 135, 17001, 864, 585, 72, 19521],
    [19060, 7624, 3050, 4193, 4193, 915, 143, 18002, 915, 620, 76, 20671], // the sheet has 619: ESIC rounds up to the next rupee
    [21180, 8472, 3389, 4660, 4659, 1017, 0, 20163, 1017, 0, 85, 22282],
    [24360, 9744, 3898, 5359, 5359, 1169, 0, 23191, 1169, 0, 97, 25626],
    [37060, 14824, 5930, 8153, 8153, 1779, 0, 35281, 1779, 0, 148, 38987],
  ];
  for (const [g, basic, hra, ta, sp, pfE, esiE, net, pfR, esiR, adm, ctc] of rows)
    assert.deepEqual(pick(at(g), ["gross", "basic", "hra", "ta", "sp", "pfE", "esiE", "net", "pfR", "esiR", "adm", "ctc"]), { gross: g, basic, hra, ta, sp, pfE, esiE, net, pfR, esiR, adm, ctc });
});

test("the payslip for a whole month gives the sheet's figures", () => {
  const s = { ...splitGross(18000, R.split), pf: true, esic: true };
  const c = compute(s, { ...coOpts({}), m: M, wd: 31, lop: 0 });
  assert.deepEqual(pick(c, ["gross", "pfW", "pfE", "esiW", "esiE", "net", "ctc"]), { gross: 18000, pfW: 7200, pfE: 864, esiW: 18000, esiE: 135, net: 17001, ctc: 19521 });
});

test("PF stops at Rs 3,000 once Basic is above Rs 25,000", () => {
  assert.equal(at(62500).pfE, 3000); // basic exactly 25,000
  assert.equal(at(80000).pfE, 3000);
});

test("salary breakup of Rs 40,002 CTC: PF Rs 1,800 under the old limit, Rs 1,826 from October 2026", () => {
  assert.deepEqual(pick(at(38050, {}, { m: "2026-08" }), ["basic", "hra", "ta", "sp", "gross", "pfE", "net", "adm", "ctc"]),
    { basic: 15220, hra: 6088, ta: 8371, sp: 8371, gross: 38050, pfE: 1800, net: 36250, adm: 152, ctc: 40002 });
  assert.deepEqual(pick(at(38050), ["pfE", "net", "ctc"]), { pfE: 1826, net: 36224, ctc: 40028 });
});

test("another company's Rs 30,000 CTC: labour-code wages, gratuity, bonus and professional tax", () => {
  const r = payRules({ wageRule: "code", adminPct: 0, ctcGrat: true, ctcBonus: true, ptAuto: true });
  const s = { basic: 13136, hra: 5254, ta: 7881, sp: 0, pf: true };
  assert.equal(esiDue(s, r, M), true); // gross is over Rs 21,000, its wages aren't
  const b = breakup({ ...s, esic: true }, r, { m: M, state: "Karnataka" });
  assert.deepEqual(pick(b, ["gross", "esiR", "pfR", "grat", "bonus", "ins", "ctc", "pfE", "ptax", "esiE", "ded", "net"]),
    { gross: 26271, esiR: 427, pfR: 1576, grat: 632, bonus: 1094, ins: 0, ctc: 30000, pfE: 1576, ptax: 200, esiE: 99, ded: 1875, net: 24396 });
  assert.equal(b.year.ptax, 2500); // Rs 200 a month and Rs 300 in February
  assert.equal(b.year.net, 24396 * 12 - 100);
});

test("labour-code wages: PF and ESIC on half of the gross when Basic is lower", () => {
  const b = at(18000, { wageRule: "code" });
  assert.deepEqual(pick(b, ["pfE", "esiE", "esiR", "net"]), { pfE: 1080, esiE: 68, esiR: 293, net: 16852 });
  assert.equal(at(40000, { wageRule: "code" }).esiE, 150);  // wages Rs 20,000: still covered
  assert.equal(at(44000, { wageRule: "code" }).esiE, 0);
});

test("the parts always add up to the gross, whatever the percentages", () => {
  for (let g = 9991; g < 10100; g++) for (const x of [R.split, { basic: 50, hra: 50, ta: 25 }, { basic: 33.33, hra: 41.7, ta: 11.1 }, { basic: 100, hra: 0, ta: 0 }]) {
    const s = splitGross(g, x);
    assert.equal(s.basic + s.hra + s.ta + s.sp, g);
    assert.ok(Object.values(s).every((v) => v >= 0 && Number.isInteger(v)), JSON.stringify(s));
  }
});

test("from take-home or CTC back to the gross", () => {
  assert.equal(grossFor("net", 17001, R, { m: M }), 18000);
  assert.equal(grossFor("ctc", 19521, R, { m: M }), 18000);
  assert.equal(grossFor("net", 36250, R, { m: "2026-08" }), 38050);
  assert.equal(grossFor("ctc", 40002, R, { m: "2026-08" }), 38050);
  for (const co of [{}, { ptAuto: true }, { wageRule: "code", ctcGrat: true, ctcBonus: true, ctcIns: 500 }, { pfCeiling: false }]) for (const t of [9000, 19900, 20100, 24800, 36250, 95000, 750000]) {
    const o = { m: M, state: "Karnataka" }, net = (g) => at(g, co, o).net, ctc = (g) => at(g, co, o).ctc;
    const g = grossFor("net", t, payRules(co), o), h = grossFor("ctc", t, payRules(co), o);
    assert.ok(net(g) >= t && net(g - 1) < t, `take-home ${t}: gross ${g} gives ${net(g)}`);
    assert.ok(ctc(h) <= t && ctc(h + 1) > t, `CTC ${t}: gross ${h} gives ${ctc(h)}`);
  }
  assert.equal(grossFor("net", 0, R, { m: M }), 0);
});

test("import: a Monthly Gross alone is split; with the parts it must agree with them", () => {
  const d = { gross: 18000 };
  assert.equal(fillFromGross(d, R), undefined);
  assert.deepEqual(d, { basic: 7200, hra: 2880, ta: 3960, sp: 3960 });
  const own = { gross: 30000, basic: 20000, hra: 10000 };
  assert.equal(fillFromGross(own, R), undefined);
  assert.deepEqual(own, { basic: 20000, hra: 10000 });
  assert.match(fillFromGross({ gross: 30000, basic: 20000 }, R), /30000.*20000/);
  const none = { name: "A" };
  assert.equal(fillFromGross(none, R), undefined);
  assert.deepEqual(none, { name: "A" });
  const same = { gross: 30000 }; // an update that keeps the gross keeps the person's own split
  fillFromGross(same, R, { basic: 20000, hra: 8000, ta: 1600, sp: 400 });
  assert.deepEqual(same, {});
});

test("custom monthly components are in the gross, take-home and CTC", () => {
  const s = { ...splitGross(24360, R.split), pf: true, esic: false };
  const b = breakup(s, R, { m: M, ex: [{ n: "Shift allowance", t: "e", a: 1000 }, { n: "Canteen", t: "d", a: 300 }] });
  assert.deepEqual(pick(b, ["gross", "ded", "net", "ctc"]), { gross: 25360, ded: 1469, net: 23891, ctc: 26626 });
});
