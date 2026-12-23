// Nobody changes their own pay or bank details. HR people can be employees too, so every way of editing an employee
// checks this: the employee page, the Excel import and the restore of a backup. Pure, so it can be tested.
export const OWN_PAY = ["basic", "hra", "ta", "sp", "extras", "pf", "esic", "payFreq", "bank", "acc", "ifsc"] as const; // pf / esic: whether they are deducted
export const OWN_PAY_MSG = "Someone else in HR must change your own pay or bank details";

type Rec = Record<string, unknown>;
const text = (k: string, v: unknown) => {
  if (k === "extras") return JSON.stringify(((v ?? []) as { k: string; a: number }[]).map((x) => [x.k, Number(x.a)]));
  if (k === "pf") return String(v !== false); // not set means PF applies
  if (k === "esic") return String(v === true); // not set means ESIC doesn't
  if (k === "payFreq") return v ? String(v) : "monthly";
  return v ? String(v) : ""; // 0 and empty mean the same
};

/** Would `next` change any pay or bank field of `now`? Fields that `next` doesn't mention stay as they are. */
export const changesPay = (now: Rec, next: Rec) => OWN_PAY.some((k) => k in next && text(k, now[k]) !== text(k, next[k]));

/** Records about one person that decide their pay, claims or access. In a restore, the restorer's own stay as they are now. */
export const OWN_ROWS = ["userroles", "payslips", "reqs", "salaryrevs", "fnfs"];

/**
 * May a backup add this record about the person restoring it? Only settled history that can't lead to a payment or an
 * approval: paid payslips, closed requests, and salary revisions without their arrears (cleared here, on the record).
 */
export function ownHistory(col: string, d: Rec): boolean {
  if (col === "payslips") return d.paid === true;
  if (col === "reqs") return ["rejected", "cancelled", "paid", "open", "answered", "closed"].includes(String(d.st)); // open / answered = help desk
  if (col !== "salaryrevs") return false; // roles and settlements are never taken
  if (d.arrTotal) d.why = `${d.why ? `${d.why}. ` : ""}Arrears of Rs ${d.arrTotal} in the backup were not carried over`;
  d.arr = []; d.arrTotal = 0;
  return true;
}
