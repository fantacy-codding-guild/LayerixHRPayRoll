/**
 * Phase 7.6: billable seats, counted on the server from the records themselves (never from a number a company enters).
 * An employee is a seat in month M if they were on the books at any point in M:
 *   joined on or before the last day of M (or no joining date), and
 *   not left before the first day of M (left = exited with a last working day), and
 *   not deleted before the first day of M.
 * Anyone who got a payslip for M is a seat too, whatever their record says now. So adding someone, paying them and
 * deleting them inside one month still counts, and so does marking people as left and back again.
 */
import { monthDays } from "./dates.ts";

export type SeatUser = { role?: string; doj?: string | null; exited?: boolean; lwd?: string | null; deletedAt?: Date | string | null };

export function seatRange(m: string) {
  const days = monthDays(m);
  return { first: days[0], last: days[days.length - 1], start: new Date(`${days[0]}T00:00:00+05:30`) }; // months run on IST
}

export function countsAsSeat(u: SeatUser, m: string) {
  if (u.role !== "emp") return false;
  const { first, last } = seatRange(m);
  if (u.doj && u.doj > last) return false;
  if (u.exited && u.lwd && u.lwd < first) return false;
  if (u.deletedAt && new Date(u.deletedAt) < seatRange(m).start) return false;
  return true;
}

/** The same rule as a MongoDB filter (cid added by the caller). */
export function seatFilter(m: string) {
  const { first, last, start } = seatRange(m);
  return {
    role: "emp",
    $and: [
      { $or: [{ doj: { $in: [null, ""] } }, { doj: { $lte: last } }] },
      { $or: [{ exited: { $ne: true } }, { lwd: { $in: [null, ""] } }, { lwd: { $gte: first } }] },
      { $or: [{ deletedAt: { $exists: false } }, { deletedAt: null }, { deletedAt: { $gte: start } }] },
    ],
  };
}
