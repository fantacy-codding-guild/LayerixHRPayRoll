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

/**
 * Collections with records about one person that decide their pay, claims, leave or access. When someone restores a
 * backup, their own stay exactly as they are here and the file's are not used at all: anything let through could be
 * edited to raise their own pay. Someone else in HR can add them from the same file.
 */
export const OWN_ROWS = ["userroles", "payslips", "reqs", "salaryrevs", "fnfs", "atts", "expenselines", "payables"];
