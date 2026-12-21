/**
 * Payout calendar (Phase 4b). Pure date logic, no database: easy to test.
 *
 * A schedule says when one kind of payment is paid out:
 *   freq "monthly"     days: [1] (once a month) or [5, 20] (twice) or more; 31 means the last day of the month
 *   freq "weekly"      weekday: 0 (Sun) .. 6 (Sat)
 *   freq "fortnightly" anchor: a first payout date; then every 14 days
 * time       "HH:MM" (IST): when the payout is made; reminders go out at this time too
 * cutoffDays an item approved less than this many days before a payout waits for the next one
 * remindDays HR and finance are reminded this many days before each payout
 * scope      who it covers: everyone, a branch, a department, or chosen people (the most specific match wins)
 * Dates are IST calendar dates as "YYYY-MM-DD".
 */
import { addDays, dayOfWeek } from "./dates.ts";

export type Freq = "monthly" | "weekly" | "fortnightly";
export type Scope = "all" | "branch" | "dept" | "people";
export type Sched = {
  _id?: unknown; name?: string; sources: string[]; freq: Freq; days?: number[]; weekday?: number; anchor?: string;
  time?: string; cutoffDays?: number; remindDays?: number; scope?: Scope; scopeIds?: string[]; active?: boolean;
};
export const CLAIM_SOURCES = ["expense", "reimbursement", "loan"];

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based
const nextMonth = (y: number, m: number) => (m === 12 ? [y + 1, 1] : [y, m + 1]);

/** Every payout date of the schedule from `from` to `to`, both included, in order. */
export function payoutDates(s: Sched, from: string, to: string): string[] {
  const out: string[] = [];
  if (from > to) return out;
  if (s.freq === "monthly") {
    const days = [...new Set((s.days ?? []).filter((d) => d >= 1 && d <= 31))].sort((a, b) => a - b);
    if (!days.length) return out;
    let [y, m] = from.slice(0, 7).split("-").map(Number);
    for (let i = 0; i < 400; i++) {
      const last = lastDay(y, m);
      for (const d of [...new Set(days.map((x) => Math.min(x, last)))]) {
        const iso = `${y}-${pad(m)}-${pad(d)}`;
        if (iso >= from && iso <= to) out.push(iso);
      }
      if (`${y}-${pad(m)}` >= to.slice(0, 7)) break;
      [y, m] = nextMonth(y, m);
    }
    return out;
  }
  let start: string;
  if (s.freq === "weekly") {
    const wd = s.weekday ?? 5;
    start = addDays(from, (wd - dayOfWeek(from) + 7) % 7);
  } else {
    const anchor = s.anchor ?? from;
    const diff = Math.round((Date.parse(from + "T00:00:00Z") - Date.parse(anchor + "T00:00:00Z")) / 86400e3);
    start = diff <= 0 ? anchor : addDays(anchor, Math.ceil(diff / 14) * 14);
  }
  for (let d = start; d <= to && out.length < 400; d = addDays(d, s.freq === "weekly" ? 7 : 14)) out.push(d);
  return out;
}

/** The first payout on or after `from` (looks up to about 13 months ahead). */
export function nextPayout(s: Sched, from: string): string | null {
  return payoutDates(s, from, addDays(from, 400))[0] ?? null;
}

/** When an item approved on `approvedOn` is paid: the first payout at least `cutoffDays` after approval. */
export function dueFor(s: Sched, approvedOn: string): string | null {
  return nextPayout(s, addDays(approvedOn, Math.max(0, s.cutoffDays ?? 0)));
}

type Emp = { _id?: unknown; branchId?: unknown; deptId?: unknown; branch?: string | null; dept?: string | null };
const RANK: Record<Scope, number> = { people: 4, dept: 3, branch: 2, all: 1 };

/** The schedule that pays this person for this kind of payment: the most specific active match. */
export function pickSchedule<T extends Sched>(list: T[], emp: Emp, source: string): T | null {
  const ids = (s: Sched) => (s.scopeIds ?? []).map(String);
  const hit = (s: Sched) => {
    const scope = s.scope ?? "all";
    if (scope === "all") return true;
    if (scope === "people") return ids(s).includes(String(emp._id));
    if (scope === "dept") return ids(s).includes(String(emp.deptId)) || (!!emp.dept && ids(s).includes(emp.dept));
    return ids(s).includes(String(emp.branchId)) || (!!emp.branch && ids(s).includes(emp.branch));
  };
  return list.filter((s) => s.active !== false && s.sources.includes(source) && hit(s))
    .sort((a, b) => RANK[b.scope ?? "all"] - RANK[a.scope ?? "all"])[0] ?? null;
}

/**
 * The payout to remind about now, or null. A reminder is due from `remindDays` before the payout, at the schedule's
 * time, until the payout day itself (so a missed cron run still sends it), and only once per payout (`sent`).
 */
export function reminderFor(s: Sched, today: string, nowHM: string, sent: string[] = []): string | null {
  const p = nextPayout(s, today);
  if (!p || sent.includes(p)) return null;
  const from = addDays(p, -Math.max(0, s.remindDays ?? 3));
  if (today < from) return null;
  if (today === from && nowHM < (s.time ?? "10:00")) return null;
  return p;
}

/** Plain words for a schedule, e.g. "Monthly on the 5th and 20th at 10:00". */
export function describe(s: Sched): string {
  const nth = (d: number) => (d >= 31 ? "last day" : `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`);
  const at = s.time ? ` at ${s.time}` : "";
  if (s.freq === "weekly") return `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][s.weekday ?? 5]}${at}`;
  if (s.freq === "fortnightly") return `Every 14 days from ${s.anchor}${at}`;
  const d = [...(s.days ?? [])].sort((a, b) => a - b).map(nth);
  return `Monthly on the ${d.length > 1 ? `${d.slice(0, -1).join(", ")} and ${d.at(-1)}` : d[0]}${at}`;
}
