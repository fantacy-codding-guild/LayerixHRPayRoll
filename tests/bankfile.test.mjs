// Bank files (Phase 4c / 4d). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { fillRows, matchResults, parseDelimited, readTable, writeFile } from "../src/lib/bankfile.ts";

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
