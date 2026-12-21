import ExcelJS from "exceljs";
import { handler, ok, HttpError } from "@/lib/api";
import { requireHr } from "@/lib/auth";

// Reads an .xlsx upload (first sheet, first row = headers) and returns it as plain text rows.
// The import wizard then treats it exactly like a CSV.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cellText(v: any): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (typeof v === "object") {
    if (Array.isArray(v.richText)) return v.richText.map((t: { text: string }) => t.text).join("").trim();
    if ("result" in v) return cellText(v.result);
    if ("text" in v) return cellText(v.text);
    return "";
  }
  return String(v).trim();
}

export const POST = handler(async (req: Request) => {
  await requireHr();
  const f = (await req.formData().catch(() => null))?.get("file"); // not an upload: treated as no file (400), not a crash
  if (!(f instanceof File)) throw new HttpError(400, "No file uploaded");
  if (!f.name.toLowerCase().endsWith(".xlsx")) throw new HttpError(400, "Only .xlsx files are supported (for .xls save as .xlsx or CSV)");
  if (f.size > 5 * 1024 * 1024) throw new HttpError(400, "File is larger than 5 MB");

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load((await f.arrayBuffer()) as ExcelJS.Buffer);
  } catch {
    throw new HttpError(400, "Could not read this Excel file");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new HttpError(400, "The workbook has no sheets");

  const headers: string[] = [];
  const seen = new Map<string, number>();
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    let h = cellText(cell.value);
    if (!h) return;
    const n = (seen.get(h) ?? 0) + 1;
    seen.set(h, n);
    if (n > 1) h = `${h} (${n})`;
    headers[col - 1] = h;
  });
  const cols = headers.map((h, i) => [h, i + 1] as const).filter(([h]) => !!h);
  if (!cols.length) throw new HttpError(400, "The first row must contain column headings");

  const rows: Record<string, string>[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1 || rows.length >= 2000) return;
    const r: Record<string, string> = {};
    for (const [h, c] of cols) r[h] = cellText(row.getCell(c).value);
    if (Object.values(r).some(Boolean)) rows.push(r);
  });
  return ok({ headers: cols.map(([h]) => h), rows });
});
