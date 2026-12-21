/**
 * Bank files (Phase 4c / 4d). No bank's layout is hard-coded: HR uploads the bank's own sample file once and maps each
 * of its columns to one of FIELDS (or a fixed value). The result file is read the same way, through a mapping.
 * Pure functions here (no database), so they are unit-tested; the service layer adds people, rights and storage.
 */
import { inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";

export const FIELDS = {
  lineRef: "Line reference (B12-001)", name: "Employee name", eid: "Employee ID", email: "Employee email",
  amount: "Amount", mode: "Mode (NEFT / IMPS / RTGS / UPI / cheque)", bank: "Bank name", acc: "Account number", ifsc: "IFSC",
  label: "What it is for (Salary December 2026, Expense claim...)", narration: "Narration (short, for the bank statement)",
  date: "Payment date", fixed: "Fixed value (same on every row)", blank: "Leave empty",
} as const;
export type Field = keyof typeof FIELDS;
export const isField = (f: unknown): f is Field => typeof f === "string" && f in FIELDS;

export type Column = { header: string; field: string; value?: string };
export type Line = { id: string; lineRef: string; name?: string; eid?: string; email?: string; amount: number; mode?: string; bank?: string; acc?: string; ifsc?: string; label?: string; date: string };

// Spreadsheet formula injection guard: text starting with = + - @ would run as a formula
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);

/** One output row per payment line, in the template's column order. */
export function fillRows(columns: Column[], lines: Line[]): (string | number)[][] {
  return lines.map((l) => columns.map((c) => {
    switch (c.field) {
      case "fixed": return safe(c.value ?? "");
      case "blank": return "";
      case "amount": return l.amount;
      case "narration": return safe((l.label ?? "").replace(/[^\w .,/-]/g, "").slice(0, 30));
      default: return safe(String((l as Record<string, unknown>)[c.field] ?? ""));
    }
  }));
}

/** The filled file in the template's format. CSV/TXT keep account numbers as text (no Excel rounding). */
export async function writeFile(t: { format?: string; delimiter?: string; header?: boolean }, headers: string[], rows: (string | number)[][]) {
  const body = t.header === false ? rows : [headers.map(safe), ...rows];
  if (t.format === "csv" || t.format === "txt") {
    const d = t.delimiter || ",";
    const esc = (v: string | number) => { const s = String(v); return s.includes(d) || s.includes('"') || /[\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return { buf: Buffer.from(body.map((r) => r.map(esc).join(d)).join("\r\n") + "\r\n", "utf8"), mime: t.format === "txt" ? "text/plain" : "text/csv", ext: t.format };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  body.forEach((r) => ws.addRow(r));
  ws.columns.forEach((c) => { c.numFmt = "@"; }); // keep long account numbers as text
  rows.forEach((r, i) => r.forEach((v, j) => { if (typeof v === "number") ws.getRow(i + (t.header === false ? 1 : 2)).getCell(j + 1).value = v; }));
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" };
}

// ---------------- checking a format ----------------

// Columns that say who gets the money or how much: they must always come from the payment line, never a fixed value,
// or one edit to a format could send every payment to the same account.
const PAYEE_HEAD = /benef|\bbene\b|payee|credit|receiver|recipient|\bto\s*(a\/?c|acc)|ifsc|amount|\bamt\b|^\s*(a\/?c|acc(oun)?t)\s*(no|num|number)?\.?\s*$|^\s*name\s*$/i;
const PAYER_HEAD = /debit|remitter|sender|corporate|\bfrom\b|client\s*code/i;
const ONCE: Field[] = ["acc", "ifsc", "amount", "name", "lineRef"];

/** Why a column mapping is unsafe or incomplete, or null when it is fine. */
export function columnProblem(columns: Column[]): string | null {
  if (columns.some((c) => !isField(c.field))) return "Unknown field in the column mapping";
  const heads = columns.map((c) => c.header.trim().toLowerCase());
  if (new Set(heads).size !== heads.length) return "Two columns have the same heading";
  if (columns.some((c) => /^[=+\-@\t\r]/.test(c.header))) return "A column heading can't start with = + - or @";
  for (const f of ONCE) if (columns.filter((c) => c.field === f).length > 1) return `"${FIELDS[f]}" can be used in one column only`;
  if (!columns.some((c) => c.field === "acc") || !columns.some((c) => c.field === "amount")) return "Map at least the account number and the amount columns";
  for (const c of columns) {
    if (c.field !== "fixed") continue;
    if (!(c.value ?? "").trim()) return `Give a value for the fixed column "${c.header}"`;
    if (PAYEE_HEAD.test(c.header) && !PAYER_HEAD.test(c.header)) return `"${c.header}" says who is paid or how much, so it must come from each payment, not a fixed value`;
  }
  return null;
}

// ---------------- reading files ----------------

const ZIP_MAX_BYTES = 40 * 1024 * 1024, ZIP_MAX_ENTRIES = 2000;
/**
 * An .xlsx is a zip: a 5 MB upload can unpack to gigabytes. Inflate every entry here with a hard output cap
 * (the sizes the zip declares are not trusted) before the spreadsheet reader sees it.
 */
export function assertZipBudget(buf: Buffer) {
  const bad = (m = "This file is not a readable .xlsx workbook") => { throw new Error(m); };
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) bad();
  // Only the plain layout is accepted, so this check and the spreadsheet reader can't read the archive differently:
  // one disk, no zip64 records, no comment, and the central directory exactly where the end record says it is.
  const disk = buf.readUInt16LE(eocd + 4), cdDisk = buf.readUInt16LE(eocd + 6), nDisk = buf.readUInt16LE(eocd + 8);
  const n = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  if (disk || cdDisk || nDisk !== n || buf.readUInt16LE(eocd + 20) !== 0 || eocd + 22 !== buf.length) bad();
  if (n === 0xffff || cdSize === 0xffffffff || p === 0xffffffff || (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50)) bad();
  if (p + cdSize !== eocd) bad();
  if (n > ZIP_MAX_ENTRIES) bad("This workbook has too many parts to read");
  let left = ZIP_MAX_BYTES;
  for (let k = 0; k < n; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) bad();
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    if (csize === 0xffffffff || usize === 0xffffffff || buf.readUInt16LE(p + 34) !== 0) bad(); // zip64 sizes / multi-disk
    if (buf.readUInt16LE(p + 8) & 0x41) bad(); // encrypted entries
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) bad();
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    if (start + csize > buf.length) bad();
    const data = buf.subarray(start, start + csize);
    let size = 0;
    if (method === 0) size = csize;
    else if (method === 8) {
      try { size = inflateRawSync(data, { maxOutputLength: left + 1 }).length; } catch { bad("This workbook unpacks to more than 40 MB, or is damaged"); }
    } else bad();
    left -= size;
    if (left < 0) bad("This workbook unpacks to more than 40 MB, or is damaged");
    p += 46 + nl + el + cl;
  }
  if (p !== eocd) bad();
}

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

/** Split CSV / delimited text, honouring quotes. The delimiter is guessed from the first line when not given. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const d = delimiter || [",", ";", "|", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) { row.push(cur.trim()); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur.trim()); cur = "";
      if (row.some(Boolean)) out.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur.trim());
  if (row.some(Boolean)) out.push(row);
  return out;
}

/** Headers and rows of an uploaded .xlsx / .csv / .txt file (first sheet, first non-empty row = headers). */
export async function readTable(buf: Buffer, fileName: string, maxRows = 5000): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  let grid: string[][];
  if (/\.xlsx$/i.test(fileName)) {
    assertZipBudget(buf);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error("The workbook has no sheets");
    grid = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (grid.length > maxRows) return;
      const r: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => { r[col - 1] = cellText(cell.value); });
      grid.push(Array.from(r, (x) => x ?? ""));
    });
  } else if (/\.(csv|txt)$/i.test(fileName)) {
    grid = parseDelimited(buf.toString("utf8")).slice(0, maxRows + 1);
  } else throw new Error("Use an .xlsx, .csv or .txt file (for .xls, save it as .xlsx first)");
  const [head, ...rest] = grid;
  if (!head?.some(Boolean)) throw new Error("The first row must contain column headings");
  const seen = new Map<string, number>();
  const headers = head.map((h, i) => {
    let x = (h || `Column ${i + 1}`).trim();
    const n = (seen.get(x) ?? 0) + 1;
    seen.set(x, n);
    if (n > 1) x = `${x} (${n})`;
    return x;
  });
  const rows = rest.map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
  return { headers, rows: rows.filter((r) => Object.values(r).some(Boolean)) };
}

// ---------------- matching the bank's result ----------------

export type Resp = { ref?: string; acc?: string; amount?: string; status?: string; utr?: string; reason?: string; date?: string; okWords?: string[] };
export const DEFAULT_OK = ["success", "successful", "paid", "processed", "completed", "credited", "executed", "settled"];
export type Outcome = { id: string; ok: boolean; utr?: string; date?: string; reason?: string; row: number };
export type Unmatched = { row: number; ref?: string; acc4?: string; amount?: number; status?: string };

const num = (s?: string) => { const n = Number(String(s ?? "").replace(/[₹,\s]|Rs\.?|INR/gi, "")); return Number.isFinite(n) ? n : NaN; };
const digits = (s?: string) => String(s ?? "").replace(/\D/g, "");
const isoDate = (s?: string) => {
  const t = String(s ?? "").trim();
  const real = (d: string) => { const x = new Date(d + "T00:00:00Z"); return !isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d ? d : undefined; }; // no 30 Feb
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return real(t.slice(0, 10));
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // Indian banks write DD/MM/YYYY
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return real(`${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`); }
  return undefined;
};

/**
 * Match result rows to the batch's open lines: by line reference first, else by account number plus amount.
 * A line is matched at most once. Rows that match nothing are returned as unmatched (account shown as last 4 digits only).
 * Status: a row is "paid" when its status contains one of okWords; with no status column, when it has a UTR.
 */
export function matchResults(resp: Resp, rows: Record<string, string>[], lines: Line[]): { outcomes: Outcome[]; unmatched: Unmatched[] } {
  if (!resp.ref && !(resp.acc && resp.amount)) throw new Error("Map the line reference column, or both the account and amount columns.");
  const ok = (resp.okWords?.length ? resp.okWords : DEFAULT_OK).map((w) => w.toLowerCase().trim()).filter(Boolean);
  const open = new Map(lines.map((l) => [l.id, l]));
  const byRef = new Map(lines.map((l) => [l.lineRef.toUpperCase(), l]));
  const outcomes: Outcome[] = [], unmatched: Unmatched[] = [];
  rows.forEach((r, i) => {
    const row = i + 2; // as the user sees it in the spreadsheet (row 1 = headers)
    const ref = resp.ref ? (r[resp.ref] ?? "").trim() : "";
    const acc = resp.acc ? digits(r[resp.acc]) : "";
    const amount = resp.amount ? num(r[resp.amount]) : NaN;
    let line = ref ? byRef.get(ref.toUpperCase()) : undefined;
    if (line && !open.has(line.id)) line = undefined; // already matched by an earlier row
    if (!line && acc && Number.isFinite(amount)) line = [...open.values()].find((l) => digits(l.acc) === acc && Math.abs(l.amount - amount) < 0.5);
    const status = resp.status ? (r[resp.status] ?? "").trim() : "";
    const utr = resp.utr ? (r[resp.utr] ?? "").trim() : "";
    if (!line) { unmatched.push({ row, ref: ref || undefined, acc4: acc ? acc.slice(-4) : undefined, amount: Number.isFinite(amount) ? amount : undefined, status: status || undefined }); return; }
    open.delete(line.id);
    const good = resp.status ? ok.some((w) => status.toLowerCase().includes(w)) && !/fail|reject|return|revers/i.test(status) : !!utr;
    outcomes.push({ id: line.id, ok: good, utr: utr || undefined, date: isoDate(resp.date ? r[resp.date] : undefined), reason: good ? undefined : ((resp.reason ? r[resp.reason] : "") || status || "Rejected by the bank").slice(0, 200), row });
  });
  return { outcomes, unmatched };
}

// ---------------- suggestions when mapping a new bank format ----------------

const GUESS: [RegExp, Field][] = [
  [/debit|remitter|corporate\s*a\/?c|from\s*a\/?c/i, "fixed"], [/ifsc/i, "ifsc"], [/(\ba\/?c\b|acc(oun)?t)\s*(no|num|number)?/i, "acc"], [/amount|amt|value/i, "amount"],
  [/e-?mail/i, "email"], [/(emp|employee)\s*(id|code|no)/i, "eid"], [/bene(ficiary)?\s*name|payee|^name$|employee\s*name/i, "name"],
  [/mode|txn\s*type|payment\s*type|tran(saction)?\s*type/i, "mode"], [/narration|remark|purpose|description/i, "narration"],
  [/(customer|client|txn|unique|your)\s*ref|line\s*ref|^ref/i, "lineRef"], [/bank\s*name|^bank$/i, "bank"], [/date/i, "date"],
];
/** Best guess of which field a bank's column header wants (the person confirms every mapping). */
export function suggestField(header: string): Field {
  for (const [re, f] of GUESS) if (re.test(header)) return f;
  return "blank";
}

/** Best guess of the result-file columns. */
export function suggestResp(headers: string[]): Resp {
  const find = (re: RegExp) => headers.find((h) => re.test(h));
  return {
    ref: find(/(customer|client|txn|unique|your)\s*ref|line\s*ref|^ref/i), acc: find(/(\ba\/?c\b|acc(oun)?t)\s*(no|num|number)?/i),
    amount: find(/amount|amt/i), status: find(/status|result/i), utr: find(/utr|bank\s*ref|rrn|transaction\s*id|ref(erence)?\s*no/i),
    reason: find(/reason|remark|error|description/i), date: find(/date/i),
  };
}
