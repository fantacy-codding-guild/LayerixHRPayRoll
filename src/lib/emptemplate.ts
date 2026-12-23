// The employee import template as a real Excel file: every column, the number-like columns formatted as Text (so
// Excel never turns an account number into 5.01E+13 or drops a leading zero), and a "How to fill" sheet with an
// example for every column. The Employees sheet has headings only: an example row there would be imported by mistake.
// The import reads only the first sheet, so the instructions and the salary calculator are never imported.
import ExcelJS from "exceljs";
import { EMP_FIELDS, EMP_SAMPLE } from "./empfields.ts";
import { breakup, esiDue, payRules, restPct, splitGross, type PayRules } from "./salary.ts";
import { esiRates, gratuityRates, pfRates } from "./statrates.ts";
import { monthOf, todayIST } from "./dates.ts";

const BLUE = "FF014098", GREEN = "FF23AD39", INPUT = "FFFFF4CC";

/** "Salary calculator": type a monthly gross, see the split, deductions, take-home and CTC. Live formulas, as on the approved sheet. */
function calculator(wb: ExcelJS.Workbook, r: PayRules) {
  const m = monthOf(todayIST()), pf = pfRates(m), esi = esiRates(m), grat = gratuityRates(m), code = r.wageRule === "code" && pf.codeWages;
  const ws = wb.addWorksheet("Salary calculator", { views: [{ state: "frozen", xSplit: 1, ySplit: 2 }] });
  ws.columns = [{ width: 44 }, ...Array.from({ length: 5 }, () => ({ width: 14 }))];
  ws.addRow(["Type a monthly gross in the yellow cells. The take-home is before professional tax and income tax."]).font = { italic: true };
  const own = r.pfSp ? "(@basic+@sp)" : "@basic"; // what counts as PF wages
  const wage = code ? `MAX(${own},ROUND(@total/2,0))` : own, esiWage = code ? wage : "@total";
  const half = pf.codeWages ? `MAX(${own},ROUND(@total/2,0))` : own; // gratuity
  const on = `${esiWage}<=${esi.ceiling}`, cap = r.pfCeiling ? `MIN(${wage},${pf.wageCeiling})` : wage;
  type L = { k: string; n: string; f?: string; b?: boolean };
  const lines: L[] = [
    { k: "gross", n: "Monthly gross (salary scale)", b: true },
    { k: "basic", n: `Basic (${r.split.basic}% of gross)`, f: `ROUND(@gross*${r.split.basic}%,0)` },
    { k: "hra", n: `HRA (${r.split.hra}% of Basic)`, f: `ROUND(@basic*${r.split.hra}%,0)` },
    { k: "ta", n: `Travel allowance (${r.split.ta}% of gross)`, f: `ROUND(@gross*${r.split.ta}%,0)` },
    { k: "sp", n: `Special allowance (the rest, about ${restPct(r.split)}%)`, f: "@gross-@basic-@hra-@ta" },
    { k: "total", n: "Gross salary", f: "SUM(@basic:@sp)", b: true },
    { k: "pfE", n: `PF, employee (${pf.pf}% of ${code ? "wages: at least half of the gross" : "Basic"}${r.pfCeiling ? `, up to Rs ${pf.wageCeiling}` : ""})`, f: `ROUND(${cap}*${pf.pf}%,0)` },
    { k: "esiE", n: `ESIC, employee (${esi.emp}%, up to Rs ${esi.ceiling})`, f: `IF(${on},ROUNDUP(${esiWage}*${esi.emp}%,0),0)` },
    { k: "net", n: "Take-home", f: "@total-@pfE-@esiE", b: true },
    { k: "pfR", n: `PF, employer (${pf.pf}%)`, f: "@pfE" },
    { k: "esiR", n: `ESIC, employer (${esi.er}%)`, f: `IF(${on},ROUNDUP(${esiWage}*${esi.er}%,0),0)` },
    ...(r.epfo
      ? [{ k: "adm", n: `PF admin charges (${pf.admin}% of PF wages)`, f: `ROUND(${cap}*${pf.admin}%,0)` }, { k: "edli", n: `EDLI (${pf.edli}% of PF wages)`, f: `ROUND(MIN(${cap},${pf.edliCeiling})*${pf.edli}%,0)` }]
      : [{ k: "adm", n: `PF admin charges (${r.adminPct}% of Basic)`, f: `ROUND(@basic*${r.adminPct}%,0)` }]),
    ...(r.ctcGrat ? [{ k: "grat", n: `Gratuity (${grat.provisionPct}% of wages)`, f: `ROUND(${half}*${grat.provisionPct}%,0)` }] : []),
    ...(r.ctcBonus ? [{ k: "bonus", n: `Annual bonus (${r.bonusPct}% of Basic)`, f: `ROUND(@basic*${r.bonusPct}%,0)` }] : []),
    ...(r.ctcIns ? [{ k: "ins", n: "Insurance", f: `${r.ctcIns}` }] : []),
  ];
  lines.push({ k: "ctc", n: "Cost to company (CTC) a month", f: `@total+SUM(@pfR:@${lines[lines.length - 1].k})`, b: true });
  const rowOf = new Map(lines.map((l, i) => [l.k, i + 2]));
  [18000, 19060, 21180, 24360, 37060].forEach((gross, i) => {
    const col = "BCDEF"[i], s = { ...splitGross(gross, r.split), pf: true };
    const v: Record<string, unknown> = { ...breakup({ ...s, esic: esiDue(s, r, m) }, { ...r, ptAuto: false }, { m }) };
    for (const l of lines) {
      const c = ws.getCell(`${col}${rowOf.get(l.k)}`);
      c.value = l.f ? { formula: l.f.replace(/@(\w+)/g, (_, k) => `${col}${rowOf.get(k)}`), result: Number(l.k === "total" ? v.gross : v[l.k]) } : gross;
      c.numFmt = "#,##,##0";
      if (l.b) c.font = { bold: true };
      if (!l.f) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INPUT } };
    }
  });
  for (const l of lines) { const c = ws.getCell(`A${rowOf.get(l.k)}`); c.value = l.n; if (l.b) c.font = { bold: true }; }
}

export async function employeeTemplate(rules: PayRules = payRules({})): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.calcProperties.fullCalcOnLoad = true; // Excel works the calculator out itself when the file is opened
  const ws = wb.addWorksheet("Employees");
  ws.columns = EMP_FIELDS.map((f) => ({ header: f.label, key: f.key, width: Math.min(32, Math.max(12, f.label.length + 4)) }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } }; // Layerix blue
  EMP_FIELDS.forEach((f, i) => {
    const c = head.getCell(i + 1);
    if (f.required) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREEN } }; // required = Layerix green
    if (f.hint) c.note = f.hint;
    if (f.text) ws.getColumn(i + 1).numFmt = "@"; // Text
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];

  calculator(wb, rules);

  const how = wb.addWorksheet("How to fill");
  how.columns = [{ header: "Column", width: 22 }, { header: "Required", width: 10 }, { header: "Example", width: 26 }, { header: "What to enter", width: 80 }];
  how.getRow(1).font = { bold: true };
  how.addRow(["", "", "", "One row per employee on the Employees sheet, starting on row 2. Keep the headings in row 1."]);
  how.addRow(["", "", "", "Branches, departments and teams that don't exist yet are created automatically during the import."]);
  how.addRow(["", "", "", "Role decides who looks after whom: a Branch manager heads the branch in their row, a Department manager their department, a Team lead their team."]);
  how.addRow(["", "", "", "Salary: fill Monthly Gross (before deductions). Know only the take-home or the CTC? Try amounts on the Salary calculator sheet, or add the person on the website, which works it out."]);
  how.addRow(["", "", "", "Importing the same file again updates people by email: nothing is duplicated, and empty cells never erase data."]);
  how.addRow([]);
  for (const f of EMP_FIELDS) how.addRow([f.label, f.required ? "Yes" : "", EMP_SAMPLE[f.key] ?? "", f.hint ?? ""]);
  how.getColumn(3).numFmt = "@";
  return Buffer.from(await wb.xlsx.writeBuffer());
}
