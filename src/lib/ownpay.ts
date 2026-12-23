// Nobody changes their own pay or bank details. HR people can be employees too, so every way of editing an employee
// checks this: the employee page, the Excel import and the restore of a backup. Pure, so it can be tested.
export const OWN_PAY = ["basic", "hra", "ta", "sp", "extras", "payFreq", "bank", "acc", "ifsc"] as const;
export const OWN_PAY_MSG = "Someone else in HR must change your own pay or bank details";

type Rec = Record<string, unknown>;
const text = (k: string, v: unknown) =>
  k === "extras" ? JSON.stringify(((v ?? []) as { k: string; a: number }[]).map((x) => [x.k, Number(x.a)])) : v ? String(v) : ""; // 0 and empty mean the same

/** Would `next` change any pay or bank field of `now`? Fields that `next` doesn't mention stay as they are. */
export const changesPay = (now: Rec, next: Rec) => OWN_PAY.some((k) => k in next && text(k, now[k]) !== text(k, next[k]));
