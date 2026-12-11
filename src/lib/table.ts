import ExcelJS from "exceljs";

export type Cell = string | number | boolean | null | undefined;

// CSV/Excel formula injection guard: text starting with = + - @ would be run as a formula by Excel
const safe = (v: Cell) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return "'" + v;
  return v;
};

/** Download response as .xlsx or .csv. Header labels match the import column names so a file can be exported, edited and re-imported. */
export async function tableResponse(name: string, headers: string[], rows: Cell[][], format: "csv" | "xlsx") {
  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(headers);
    rows.forEach((r) => ws.addRow(r.map((v) => (v === null || v === undefined ? "" : v))));
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F4AA3" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.columns.forEach((c, i) => {
      const longest = Math.max(headers[i].length, ...rows.slice(0, 200).map((r) => String(r[i] ?? "").length));
      c.width = Math.min(40, Math.max(10, longest + 2));
    });
    const buf = await wb.xlsx.writeBuffer();
    return new Response(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  const esc = (v: Cell) => `"${String(safe(v)).replace(/"/g, '""')}"`;
  const csv = "\uFEFF" + [headers, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
