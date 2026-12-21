// Bank files (Phase 4c / 4d). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertZipBudget, columnProblem, fillRows, matchResults, parseDelimited, readTable, suggestField, writeFile } from "../src/lib/bankfile.ts";

const lines = [
  { id: "p1", lineRef: "B7-001", name: "Asha Rao", amount: 40000, mode: "NEFT", bank: "SBI", acc: "123456789012", ifsc: "SBIN0000001", label: "Salary December 2026", date: "2027-01-01" },
  { id: "p2", lineRef: "B7-002", name: "Ravi K", amount: 1200, mode: "NEFT", bank: "HDFC", acc: "998877665544", ifsc: "HDFC0000001", label: "Expense claim, 3 line(s)", date: "2027-01-01" },
  { id: "p3", lineRef: "B7-003", name: "=cmd|evil", amount: 3000, mode: "IMPS", acc: "555566667777", ifsc: "ICIC0000001", label: "Loan", date: "2027-01-01" },
];

test("rows follow the mapped columns, fixed values and blanks; formulas are neutralised", () => {
  const cols = [{ header: "Debit A/c", field: "fixed", value: "00112233" }, { header: "Beneficiary", field: "name" }, { header: "A/c", field: "acc" }, { header: "IFSC", field: "ifsc" }, { header: "Amt", field: "amount" }, { header: "Remarks", field: "narration" }, { header: "Spare", field: "blank" }];
  const rows = fillRows(cols, lines);
  assert.deepEqual(rows[0], ["00112233", "Asha Rao", "123456789012", "SBIN0000001", 40000, "Salary December 2026", ""]);
  assert.equal(rows[1][5], "Expense claim, 3 lines"); // narration keeps only safe characters, max 30
  assert.equal(rows[2][1], "'=cmd|evil");
});

test("CSV output keeps account numbers as text and quotes when needed", async () => {
  const f = await writeFile({ format: "csv" }, ["Name", "A/c", "Amt"], [["Rao, Asha", "123456789012", 40000]]);
  assert.equal(f.buf.toString("utf8"), 'Name,A/c,Amt\r\n"Rao, Asha",123456789012,40000\r\n');
  const t = await writeFile({ format: "txt", delimiter: "|", header: false }, ["x"], [["a", 1]]);
  assert.equal(t.buf.toString("utf8"), "a|1\r\n");
});

test("delimited text: quotes, guessed delimiter, blank lines skipped", () => {
  assert.deepEqual(parseDelimited('a;b;c\r\n"x;1";2;"say ""hi"""\n\n3;4;5'), [["a", "b", "c"], ["x;1", "2", 'say "hi"'], ["3", "4", "5"]]);
});

test("an xlsx made by writeFile reads back with the same headers and values", async () => {
  const f = await writeFile({ format: "xlsx" }, ["Ref", "A/c", "Amt"], [["B7-001", "123456789012", 40000]]);
  const t = await readTable(f.buf, "x.xlsx");
  assert.deepEqual(t.headers, ["Ref", "A/c", "Amt"]);
  assert.deepEqual(t.rows[0], { Ref: "B7-001", "A/c": "123456789012", Amt: "40000" });
});

test("result matching: by reference, else account + amount; failures keep a reason; strangers are unmatched", () => {
  const resp = { ref: "Ref", acc: "Account", amount: "Amount", status: "Status", utr: "UTR", reason: "Remarks", date: "Date" };
  const rows = [
    { Ref: "B7-001", Account: "", Amount: "40,000.00", Status: "Success", UTR: "SBIN227000111", Remarks: "", Date: "02/01/2027" },
    { Ref: "", Account: "998877665544", Amount: "1200", Status: "Rejected", UTR: "", Remarks: "Account closed", Date: "" },
    { Ref: "B9-999", Account: "111122223333", Amount: "500", Status: "Success", UTR: "X1", Remarks: "", Date: "" },
    { Ref: "B7-001", Account: "", Amount: "40000", Status: "Success", UTR: "DUP", Remarks: "", Date: "" }, // same line twice
  ];
  const { outcomes, unmatched } = matchResults(resp, rows, lines);
  assert.deepEqual(outcomes.find((o) => o.id === "p1"), { id: "p1", ok: true, utr: "SBIN227000111", date: "2027-01-02", reason: undefined, row: 2 });
  assert.deepEqual(outcomes.find((o) => o.id === "p2"), { id: "p2", ok: false, utr: undefined, date: undefined, reason: "Account closed", row: 3 });
  assert.equal(outcomes.some((o) => o.id === "p3"), false); // not in the file: stays open
  assert.deepEqual(unmatched.map((u) => [u.row, u.ref, u.acc4]), [[4, "B9-999", "3333"], [5, "B7-001", undefined]]);
});

test("'Failed' never counts as paid even if it contains an ok word; no status column means UTR = paid", () => {
  const a = matchResults({ ref: "R", status: "S", okWords: ["processed"] }, [{ R: "B7-001", S: "Processed - failed" }], lines);
  assert.equal(a.outcomes[0].ok, false);
  const b = matchResults({ ref: "R", utr: "U" }, [{ R: "B7-001", U: "UTR1" }, { R: "B7-002", U: "" }], lines);
  assert.deepEqual(b.outcomes.map((o) => o.ok), [true, false]);
  assert.throws(() => matchResults({ status: "S" }, [], lines), /line reference/);
});

test("a format can't put a fixed value where the payee or amount goes, or map them twice", () => {
  const base = [{ header: "Debit Account", field: "fixed", value: "0001112223" }, { header: "Beneficiary Account No", field: "acc" }, { header: "Amount", field: "amount" }];
  assert.equal(columnProblem(base), null);
  for (const h of ["Beneficiary Account No", "Credit Account", "Bene Name", "To A/c", "IFSC", "Amount", "Account Number"]) {
    const cols = [...base, { header: base.some((c) => c.header === h) ? `${h} 2` : h, field: "fixed", value: "999" }];
    assert.match(columnProblem(cols) ?? "", /who is paid|how much/, h);
  }
  assert.match(columnProblem([...base, { header: "Account 2", field: "acc" }]), /one column only/);
  assert.match(columnProblem([...base, { header: "amount", field: "blank" }]), /same heading/);
  assert.match(columnProblem([...base, { header: "=HYPERLINK(1)", field: "blank" }]), /can't start/);
  assert.match(columnProblem([base[0], base[1]]), /account number and the amount/);
  assert.match(columnProblem([{ ...base[0], value: " " }, base[1], base[2]]), /Give a value/);
});

test("headings are formula-guarded and 'Transaction Amount' is an amount, 'Debit Account' a fixed value", async () => {
  const f = await writeFile({ format: "csv" }, ["=cmd", "Amount"], [["a", 1]]);
  assert.equal(f.buf.toString().split("\r\n")[0], "'=cmd,Amount");
  assert.equal(suggestField("Transaction Amount"), "amount");
  assert.equal(suggestField("Debit Account"), "fixed");
  assert.equal(suggestField("Bene A/C No"), "acc");
});

test("an .xlsx that unpacks to more than 40 MB is refused before the spreadsheet reader sees it", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const zip = (name, raw) => {
    const data = deflateRawSync(raw), n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(10, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(10, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(0, 42);
    const cdOff = 30 + n.length + data.length, cd = Buffer.concat([ch, n]);
    const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(1, 8); eo.writeUInt16LE(1, 10); eo.writeUInt32LE(cd.length, 12); eo.writeUInt32LE(cdOff, 16);
    return Buffer.concat([lh, n, data, cd, eo]);
  };
  const bomb = zip("xl/sharedStrings.xml", Buffer.alloc(60 * 1024 * 1024)); // declares 10 bytes, really 60 MB
  assert.ok(bomb.length < 200_000);
  assert.throws(() => assertZipBudget(bomb), /40 MB/);
  await assert.rejects(readTable(bomb, "bomb.xlsx"), /40 MB/);
  assert.doesNotThrow(() => assertZipBudget(zip("a.xml", Buffer.alloc(1000))));
  const real = await writeFile({ format: "xlsx" }, ["A", "B"], [["x", 1]]);
  assert.doesNotThrow(() => assertZipBudget(real.buf));
  const ok = zip("a.xml", Buffer.alloc(1000));
  const shifted = Buffer.from(ok); shifted.writeUInt32LE(shifted.readUInt32LE(shifted.length - 6) + 1, shifted.length - 6); // central directory offset off by one
  assert.throws(() => assertZipBudget(shifted));
  const z64 = Buffer.from(ok); z64.writeUInt16LE(0xffff, z64.length - 12); // zip64 marker in the end record
  assert.throws(() => assertZipBudget(z64));
  assert.throws(() => assertZipBudget(Buffer.concat([ok, Buffer.from("x")]))); // trailing bytes after the end record
});
