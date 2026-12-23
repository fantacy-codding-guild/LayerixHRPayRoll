import { monthSummary } from "./payroll.ts";

type Day = { d: string; s: string };
type LeaveSpan = { from: string; to: string; half?: string };

/**
 * Past working days of a month with nothing recorded: the same days payroll counts as loss of pay for not being marked.
 * Leaves out weekly offs, holidays, leave (also when it still waits for approval), days before joining or after the
 * last working day, and today, which isn't over yet.
 */
export function missedDays(m: string, o: { weeklyOff: number[]; holidays: string[]; att: Day[]; leaves: LeaveSpan[]; today: string; doj?: string; lwd?: string }) {
  const leaves = o.leaves.map((l) => ({ from: l.from, to: l.to, half: l.half, p: "none" }));
  return monthSummary(m, { ...o, leaves }).unmarked.filter((d) => d < o.today);
}
