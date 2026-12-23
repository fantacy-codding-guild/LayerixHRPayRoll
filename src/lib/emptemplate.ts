// The employee import template as a real Excel file: every column, the number-like columns formatted as Text (so
// Excel never turns an account number into 5.01E+13 or drops a leading zero), and a "How to fill" sheet with an
// example for every column. The Employees sheet has headings only: an example row there would be imported by mistake.
// The import reads only the first sheet, so the instructions are never imported.
import ExcelJS from "exceljs";
import { EMP_FIELDS, EMP_SAMPLE } from "./empfields.ts";

export async function employeeTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Employees");
  ws.columns = EMP_FIELDS.map((f) => ({ header: f.label, key: f.key, width: Math.min(32, Math.max(12, f.label.length + 4)) }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF014098" } }; // Layerix blue
  EMP_FIELDS.forEach((f, i) => {
    const c = head.getCell(i + 1);
    if (f.required) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF23AD39" } }; // required = Layerix green
    if (f.hint) c.note = f.hint;
    if (f.text) ws.getColumn(i + 1).numFmt = "@"; // Text
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const how = wb.addWorksheet("How to fill");
  how.columns = [{ header: "Column", width: 22 }, { header: "Required", width: 10 }, { header: "Example", width: 26 }, { header: "What to enter", width: 80 }];
  how.getRow(1).font = { bold: true };
  how.addRow(["", "", "", "One row per employee on the Employees sheet, starting on row 2. Keep the headings in row 1."]);
  how.addRow(["", "", "", "Branches, departments and teams that don't exist yet are created automatically during the import."]);
  how.addRow(["", "", "", "Role decides who looks after whom: a Branch manager heads the branch in their row, a Department manager their department, a Team lead their team."]);
  how.addRow(["", "", "", "Importing the same file again updates people by email: nothing is duplicated, and empty cells never erase data."]);
  how.addRow([]);
  for (const f of EMP_FIELDS) how.addRow([f.label, f.required ? "Yes" : "", EMP_SAMPLE[f.key] ?? "", f.hint ?? ""]);
  how.getColumn(3).numFmt = "@";
  return Buffer.from(await wb.xlsx.writeBuffer());
}
