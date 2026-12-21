// Itemised expense claims (Phase 3). Pure code: no database, unit-tested in tests/expenses.test.mjs.
// Saving drafts, receipts and reviews lives in lib/expenseservice.ts.

/** actual = the bill amount; per_km = km x rate (own vehicle); per_day = days x daily allowance. */
export type CatKind = "actual" | "per_km" | "per_day";
export type TaxTreatment = "reimbursement" | "taxable_allowance";

export type Category = {
  id?: string; key?: string; name: string; kind: CatKind;
  rate?: number;                    // per_km: rupees per km
  rateFoodProvided?: number;        // per_day: daily allowance when the company provides food
  rateFoodNotProvided?: number;     // per_day: daily allowance when it does not
  dailyLimit?: number | null; monthlyLimit?: number | null; // per employee, flagged when exceeded
  receiptAbove?: number | null;     // receipt needed above this amount: 0 = always, null = never
  receiptHard?: boolean;            // true = can't submit without it (material); false = flagged for the approver
  needsReason?: boolean;            // a reason of at least 10 characters
  needsRoute?: boolean;             // from / to places
  taxTreatment: TaxTreatment;       // confirm with your CA (plan SPEC-15)
  active?: boolean;
};

/** Seeded per company; HR edits rates and limits. Tax treatment defaults are placeholders until a CA signs off. */
export const DEFAULT_CATEGORIES: Category[] = [
  { key: "bike", name: "Travel - own two-wheeler", kind: "per_km", rate: 5, receiptAbove: null, needsRoute: true, taxTreatment: "reimbursement" },
  { key: "ticket", name: "Travel - bus, train, cab, flight", kind: "actual", receiptAbove: 200, needsRoute: true, taxTreatment: "reimbursement" },
  { key: "da", name: "Daily allowance", kind: "per_day", rateFoodProvided: 300, rateFoodNotProvided: 600, receiptAbove: null, taxTreatment: "taxable_allowance" },
  { key: "material", name: "Material purchase", kind: "actual", receiptAbove: 0, receiptHard: true, needsReason: true, taxTreatment: "reimbursement" },
  { key: "food", name: "Food and meals", kind: "actual", dailyLimit: 500, receiptAbove: 200, taxTreatment: "reimbursement" },
  { key: "other", name: "Other", kind: "actual", receiptAbove: 200, needsReason: true, taxTreatment: "reimbursement" },
];

export type LineInput = {
  date: string; km?: number; foodProvided?: boolean; amount?: number;
  from?: string; to?: string; mode?: string; ticketRef?: string; item?: string; vendor?: string; billNo?: string; reason?: string;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The amount and rate for a line, computed on the server. For per_km and per_day lines anything the employee sends as
 * `amount` is ignored, so a computed amount can't be changed. The rate is snapshotted on the line.
 */
export function computeLine(c: Category, i: LineInput): { amount: number; rate: number | null; error?: string } {
  if (c.kind === "per_km") {
    const km = Number(i.km);
    if (!(km > 0) || km > 2000) return { amount: 0, rate: null, error: "Enter the distance in km (up to 2,000 a day)" };
    const rate = Number(c.rate ?? 0);
    return { amount: r2(km * rate), rate };
  }
  if (c.kind === "per_day") {
    const rate = Number(i.foodProvided ? c.rateFoodProvided ?? 0 : c.rateFoodNotProvided ?? 0);
    return { amount: r2(rate), rate }; // one line = one day; the allowance for the day is the rate
  }
  const amt = r2(Number(i.amount));
  if (!(amt > 0) || amt > 1000000) return { amount: 0, rate: null, error: "Enter a valid amount" };
  return { amount: amt, rate: null };
}

/** Field rules that don't need the database. Returns the first problem, or null. */
export function lineProblem(c: Category, i: LineInput): string | null {
  if (c.needsRoute && (!i.from?.trim() || !i.to?.trim())) return "Enter where you travelled from and to";
  if (c.needsReason && (i.reason ?? "").trim().length < 10) return "Give a reason of at least 10 characters";
  if (c.key === "material" && !i.item?.trim()) return "Enter the item bought";
  return computeLine(c, i).error ?? null;
}

/** Receipt needed: receiptAbove 0 = always, null = never, otherwise above that amount. */
export const needsReceipt = (c: Category, amount: number) => c.receiptAbove != null && (c.receiptAbove === 0 || amount > c.receiptAbove);

// ---------------- flags shown to the approver ----------------
export const FLAG_LABEL: Record<string, string> = {
  over_daily: "Over the daily limit", over_monthly: "Over the monthly limit", duplicate: "Possible duplicate bill",
  weekend_holiday: "Weekend or holiday", late: "Claimed late", missing_receipt: "Receipt missing", on_leave: "On leave that day",
};
export type FlagCtx = {
  weeklyOff: number[]; holidays: string[]; leaveDates: Set<string>; today: string; claimDays: number;
  sameDayCatTotal: number;   // this employee, this category, this date, EXCLUDING this line
  monthCatTotal: number;     // this employee, this category, this month, EXCLUDING this line
  duplicateBill: boolean;    // same bill no. and amount already claimed by anyone in the company (not rejected)
  hasReceipt: boolean;
};
const dow = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();

export function flagsFor(c: Category, date: string, amount: number, x: FlagCtx): string[] {
  const f: string[] = [];
  if (c.dailyLimit != null && x.sameDayCatTotal + amount > c.dailyLimit) f.push("over_daily");
  if (c.monthlyLimit != null && x.monthCatTotal + amount > c.monthlyLimit) f.push("over_monthly");
  if (x.duplicateBill) f.push("duplicate");
  if (x.weeklyOff.includes(dow(date)) || x.holidays.includes(date)) f.push("weekend_holiday");
  if ((Date.parse(x.today) - Date.parse(date)) / 86400e3 > x.claimDays) f.push("late");
  if (needsReceipt(c, amount) && !x.hasReceipt) f.push("missing_receipt");
  if (x.leaveDates.has(date)) f.push("on_leave");
  return f;
}

// ---------------- per-line review ----------------
/** apSt: the line's standing after the latest review. apAmt: the amount currently approved (starts at the claimed amount). */
export type Line = { id: string; amount: number; apAmt: number; apSt: "pending" | "approved" | "reduced" | "rejected" };
export type LineDecision = { id: string; action: "approve" | "reduce" | "reject"; amount?: number; note?: string };

/**
 * Applies an approver's line decisions. Lines not mentioned keep their standing and are treated as approved at their
 * current amount. A reviewer may only lower an amount (later approvers see the earlier reduction), never raise it, and
 * every change needs a reason. Throws a message on invalid input.
 */
export function applyReview(lines: Line[], decisions: LineDecision[]): Line[] {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  if (byId.size !== decisions.length) throw new Error("Each line can be decided once");
  for (const d of decisions) if (!lines.some((l) => l.id === d.id)) throw new Error("Unknown line in the review");
  return lines.map((l) => {
    const d = byId.get(l.id);
    if (!d || d.action === "approve") return { ...l, apSt: l.apSt === "rejected" ? "rejected" : l.apSt === "reduced" ? "reduced" : "approved" };
    if ((d.note ?? "").trim().length < 3) throw new Error("Give a reason for every reduced or rejected line");
    if (d.action === "reject") return { ...l, apAmt: 0, apSt: "rejected" };
    const amt = r2(Number(d.amount));
    if (l.apSt === "rejected") throw new Error("A rejected line can't be reduced");
    if (!(amt >= 0) || amt >= l.apAmt) throw new Error(`A reduced amount must be less than ${l.apAmt}`);
    return amt === 0 ? { ...l, apAmt: 0, apSt: "rejected" } : { ...l, apAmt: amt, apSt: "reduced" };
  });
}

export const claimed = (lines: { amount: number }[]) => r2(lines.reduce((a, l) => a + l.amount, 0));
export const approvedTotal = (lines: { apAmt: number; apSt: string }[]) => r2(lines.reduce((a, l) => a + (l.apSt === "rejected" ? 0 : l.apAmt), 0));
